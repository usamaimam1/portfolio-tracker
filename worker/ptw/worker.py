"""The claim-and-execute loop."""

from __future__ import annotations

import contextlib
import logging
import signal
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

import requests

from . import jobs as jobs_mod
from . import psx
from .config import Settings
from .db import Db
from .documents import (
    PermanentError,
    handle_download,
    handle_extract,
    handle_parse,
)
from .memos import handle_extract_claims, handle_fetch_transcript, handle_ingest_youtube
from .reviewer import handle_review
from .thesis import handle_thesis
from .valuation import handle_value

log = logging.getLogger(__name__)

DOWNLOAD_KIND = 'download_document'
PARSE_KIND = 'parse_document'
EXTRACT_KIND = 'extract_facts'
YOUTUBE_KIND = 'ingest_youtube'
TRANSCRIPT_KIND = 'fetch_transcript'
CLAIMS_KIND = 'extract_claims'
VALUE_KIND = 'value_company'
THESIS_KIND = 'write_thesis'
REVIEW_KIND = 'review_document'

KINDS = (
    DOWNLOAD_KIND,
    PARSE_KIND,
    EXTRACT_KIND,
    YOUTUBE_KIND,
    TRANSCRIPT_KIND,
    CLAIMS_KIND,
    VALUE_KIND,
    THESIS_KIND,
    REVIEW_KIND,
)

# Network-bound stages run a few at a time; CPU-bound and paid stages run one
# at a time so a bad batch cannot burn the LLM budget.
PARALLEL_KINDS = (DOWNLOAD_KIND, TRANSCRIPT_KIND)


class Worker:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.db = Db(settings)
        self.stopping = threading.Event()
        self._local = threading.local()

    # ------------------------------------------------------------- sessions
    def _session(self) -> requests.Session:
        session = getattr(self._local, 'session', None)
        if session is None:
            session = requests.Session()
            self._local.session = session
        return session

    def stop(self, *_args: Any) -> None:
        log.info('stop requested, finishing current work')
        self.stopping.set()

    # -------------------------------------------------------------- execute
    def _handler(self, job: dict[str, Any]) -> Callable[[], dict[str, Any]]:
        kind = job['kind']
        if kind == DOWNLOAD_KIND:
            return lambda: handle_download(self.db, self.settings, job, self._session())
        if kind == TRANSCRIPT_KIND:
            return lambda: handle_fetch_transcript(self.db, self.settings, job)
        if kind == YOUTUBE_KIND:
            return lambda: handle_ingest_youtube(self.db, self.settings, job)
        if kind == PARSE_KIND:
            return lambda: handle_parse(self.db, self.settings, job)
        if kind == EXTRACT_KIND:
            return lambda: handle_extract(self.db, self.settings, job)
        if kind == CLAIMS_KIND:
            return lambda: handle_extract_claims(self.db, self.settings, job)
        if kind == VALUE_KIND:
            return lambda: handle_value(self.db, self.settings, job)
        if kind == THESIS_KIND:
            return lambda: handle_thesis(self.db, self.settings, job)
        if kind == REVIEW_KIND:
            return lambda: handle_review(self.db, self.settings, job)
        raise PermanentError(f'unsupported kind {kind}')

    def _execute(self, job: dict[str, Any]) -> None:
        label = f"{job['kind']} {job['id'][:8]}"
        started = time.monotonic()
        try:
            result = self._handler(job)()
            jobs_mod.complete(self.db, job)
            log.info('%s done in %.1fs: %s', label, time.monotonic() - started, result)
        except PermanentError as exc:
            jobs_mod.fail(self.db, job, str(exc), retryable=False)
        except psx.DownloadError as exc:
            jobs_mod.fail(self.db, job, str(exc), retryable=exc.retryable)
        except Exception as exc:  # noqa: BLE001 - a bad job must not kill the loop
            log.exception('%s crashed', label)
            jobs_mod.fail(self.db, job, f'{type(exc).__name__}: {exc}', retryable=True)

    # ---------------------------------------------------------------- loops
    def process_once(self) -> int:
        """Claim and run one batch of each stage.

        Downloads and the rest are claimed separately and in that order: a
        backlog of downloads used to starve parsing, because both shared one
        claim ordered by run_after and there were always older downloads.
        """
        handled = 0

        network = jobs_mod.claim(
            self.db,
            limit=self.settings.concurrency,
            worker_id=self.settings.worker_id,
            kinds=list(PARALLEL_KINDS),
        )
        if network:
            with ThreadPoolExecutor(max_workers=self.settings.concurrency) as pool:
                futures = {pool.submit(self._execute, job): job for job in network}
                for future in as_completed(futures):
                    future.result()
            handled += len(network)

        serial_kinds = [kind for kind in KINDS if kind not in PARALLEL_KINDS]
        serial = jobs_mod.claim(
            self.db,
            limit=max(self.settings.concurrency * 2, 4),
            worker_id=self.settings.worker_id,
            kinds=serial_kinds,
        )
        for job in serial:
            if self.stopping.is_set():
                break
            self._execute(job)
        handled += len(serial)

        return handled

    def run_until_empty(self) -> None:
        handled = 0
        while not self.stopping.is_set():
            count = self.process_once()
            if count == 0:
                break
            handled += count
        log.info('queue drained (%d job(s) handled)', handled)

    def run_forever(self) -> None:
        log.info('worker %s polling every %ds', self.settings.worker_id, self.settings.poll_seconds)
        while not self.stopping.is_set():
            count = self.process_once()
            if count == 0:
                self.stopping.wait(self.settings.poll_seconds)
        log.info('worker stopped')

    # -------------------------------------------------------------- helpers
    def install_signal_handlers(self) -> None:
        for sig in (signal.SIGINT, signal.SIGTERM):
            with contextlib.suppress(ValueError):  # not in the main thread
                signal.signal(sig, self.stop)
