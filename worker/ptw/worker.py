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
from .documents import PermanentError, handle_download, handle_extract, handle_parse

log = logging.getLogger(__name__)

DOWNLOAD_KIND = 'download_document'
PARSE_KIND = 'parse_document'
EXTRACT_KIND = 'extract_facts'
KINDS = (DOWNLOAD_KIND, PARSE_KIND, EXTRACT_KIND)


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
    def _execute(
        self, job: dict[str, Any], handler: Callable[[dict[str, Any]], dict[str, Any]]
    ) -> None:
        label = f"{job['kind']} {job['id'][:8]}"
        started = time.monotonic()
        try:
            result = handler(job)
            jobs_mod.complete(self.db, job)
            log.info('%s done in %.1fs: %s', label, time.monotonic() - started, result)
        except PermanentError as exc:
            jobs_mod.fail(self.db, job, str(exc), retryable=False)
        except psx.DownloadError as exc:
            jobs_mod.fail(self.db, job, str(exc), retryable=exc.retryable)
        except Exception as exc:  # noqa: BLE001 - a bad job must not kill the loop
            log.exception('%s crashed', label)
            jobs_mod.fail(self.db, job, f'{type(exc).__name__}: {exc}', retryable=True)

    def _run_download(self, job: dict[str, Any]) -> None:
        self._execute(
            job,
            lambda j: handle_download(self.db, self.settings, j, self._session()),
        )

    def _run_parse(self, job: dict[str, Any]) -> None:
        self._execute(job, lambda j: handle_parse(self.db, self.settings, j))

    def _run_extract(self, job: dict[str, Any]) -> None:
        self._execute(job, lambda j: handle_extract(self.db, self.settings, j))

    # ---------------------------------------------------------------- loops
    def process_once(self) -> int:
        """Claim one batch and run it. Returns how many jobs were handled."""
        claimed = jobs_mod.claim(
            self.db,
            limit=max(self.settings.concurrency * 2, 1),
            worker_id=self.settings.worker_id,
            kinds=list(KINDS),
        )
        if not claimed:
            return 0

        downloads = [job for job in claimed if job['kind'] == DOWNLOAD_KIND]
        parses = [job for job in claimed if job['kind'] == PARSE_KIND]
        extracts = [job for job in claimed if job['kind'] == EXTRACT_KIND]
        unknown = [job for job in claimed if job['kind'] not in KINDS]
        for job in unknown:
            jobs_mod.fail(self.db, job, f'unsupported kind {job["kind"]}', retryable=False)

        # Downloads are network-bound and PSX throttles per connection, so a few
        # in flight turn a 6-minute file into 6 minutes for several files.
        if downloads:
            with ThreadPoolExecutor(max_workers=self.settings.concurrency) as pool:
                futures = {pool.submit(self._run_download, job): job for job in downloads}
                for future in as_completed(futures):
                    future.result()

        # Parsing and extraction are CPU-bound, so threads would not help.
        for job in parses:
            if self.stopping.is_set():
                break
            self._run_parse(job)

        for job in extracts:
            if self.stopping.is_set():
                break
            self._run_extract(job)

        return len(claimed)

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
