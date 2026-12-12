"""Job queue lifecycle.

`claim_jobs` (migration 019/020) does the atomic claim with
`for update skip locked`, so several workers can run side by side without
handing out the same job twice.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from .db import Db

log = logging.getLogger(__name__)

BACKOFF_BASE_S = 60
BACKOFF_MAX_S = 900


def claim(db: Db, limit: int, worker_id: str, kinds: list[str]) -> list[dict[str, Any]]:
    rows = db.rpc(
        'claim_jobs',
        {'p_limit': max(1, limit), 'p_worker': worker_id, 'p_kinds': kinds},
    )
    return list(rows or [])


def complete(db: Db, job: dict[str, Any]) -> None:
    db.update(
        'jobs',
        {'id': f"eq.{job['id']}"},
        {
            'status': 'done',
            'last_error': None,
            'locked_by': None,
            'locked_at': None,
            'updated_at': datetime.now(timezone.utc).isoformat(),
        },
    )


def fail(db: Db, job: dict[str, Any], message: str, *, retryable: bool = True) -> str:
    """Return the status the job ended in: `queued` (retry) or `error`."""
    attempts = int(job.get('attempts') or 1)
    max_attempts = int(job.get('max_attempts') or 3)
    now = datetime.now(timezone.utc)
    text = message[:1000]

    if retryable and attempts < max_attempts:
        backoff = min(BACKOFF_BASE_S * (2 ** max(0, attempts - 1)), BACKOFF_MAX_S)
        db.update(
            'jobs',
            {'id': f"eq.{job['id']}"},
            {
                'status': 'queued',
                'last_error': text,
                'run_after': (now + timedelta(seconds=backoff)).isoformat(),
                'locked_by': None,
                'locked_at': None,
                'updated_at': now.isoformat(),
            },
        )
        log.warning('job %s failed (attempt %d/%d), retrying in %ds: %s',
                    job['id'], attempts, max_attempts, backoff, text)
        return 'queued'

    db.update(
        'jobs',
        {'id': f"eq.{job['id']}"},
        {
            'status': 'error',
            'last_error': text,
            'attempts': max_attempts,
            'locked_by': None,
            'locked_at': None,
            'updated_at': now.isoformat(),
        },
    )
    log.error('job %s failed permanently: %s', job['id'], text)
    return 'error'


def recover_stale(db: Db, older_than_minutes: int = 20) -> int:
    """Put jobs back in the queue when a worker died while holding them."""
    cutoff = (
        datetime.now(timezone.utc) - timedelta(minutes=older_than_minutes)
    ).isoformat()
    rows = db.update(
        'jobs',
        {
            'status': 'eq.running',
            'locked_at': f'lt.{cutoff}',
        },
        {
            'status': 'queued',
            'locked_by': None,
            'locked_at': None,
            'updated_at': datetime.now(timezone.utc).isoformat(),
        },
    )
    if rows:
        log.warning('requeued %d stale job(s)', len(rows))
    return len(rows)


def queue_status(db: Db) -> dict[str, int]:
    counts: dict[str, int] = {}
    for row in db.select('jobs', 'status'):
        status = str(row.get('status'))
        counts[status] = counts.get(status, 0) + 1
    return counts
