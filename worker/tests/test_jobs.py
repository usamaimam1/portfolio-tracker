"""Retry and de-duplication rules for the job queue."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest

from ptw import documents, jobs
from ptw.documents import PermanentError


class FakeDb:
    def __init__(self, select_rows: list[dict[str, Any]] | None = None) -> None:
        self.select_rows = select_rows or []
        self.selects: list[tuple[str, dict[str, Any]]] = []
        self.updates: list[dict[str, Any]] = []
        self.inserts: list[Any] = []

    def select(self, table: str, columns: str = '*', **filters: Any) -> list[dict[str, Any]]:
        self.selects.append((table, filters))
        return self.select_rows

    def update(
        self, table: str, filters: dict[str, str], values: dict[str, Any]
    ) -> list[dict[str, Any]]:
        self.updates.append({'table': table, 'filters': filters, 'values': values})
        return []

    def insert(self, table: str, rows: Any, **kwargs: Any) -> list[dict[str, Any]]:
        self.inserts.append({'table': table, 'rows': rows, **kwargs})
        return [{'id': 'job-new'}]


def test_enqueue_reuses_a_pending_job():
    db = FakeDb(select_rows=[{'id': 'existing-job'}])
    assert documents.enqueue_job(db, 'parse_document', {'documentId': 'doc-1'}) == 'existing-job'
    assert db.inserts == []


def test_enqueue_inserts_when_nothing_is_pending():
    db = FakeDb()
    assert documents.enqueue_job(db, 'parse_document', {'documentId': 'doc-1'}) == 'job-new'
    assert db.inserts[0]['table'] == 'jobs'
    assert db.inserts[0]['rows'] == {
        'user_id': None,
        'kind': 'parse_document',
        'payload': {'documentId': 'doc-1'},
    }


def test_fail_requeues_with_backoff_while_attempts_remain():
    db = FakeDb()
    job = {'id': 'job-1', 'attempts': 1, 'max_attempts': 3}
    status = jobs.fail(db, job, 'PSX timed out', retryable=True)

    assert status == 'queued'
    values = db.updates[0]['values']
    assert values['status'] == 'queued'
    assert values['locked_by'] is None
    run_after = datetime.fromisoformat(values['run_after'])
    delay = (run_after - datetime.now(timezone.utc)).total_seconds()
    assert 50 <= delay <= 70


def test_fail_backoff_grows_with_attempts():
    db = FakeDb()
    jobs.fail(db, {'id': 'job-1', 'attempts': 3, 'max_attempts': 5}, 'boom', retryable=True)
    run_after = datetime.fromisoformat(db.updates[0]['values']['run_after'])
    delay = (run_after - datetime.now(timezone.utc)).total_seconds()
    assert 230 <= delay <= 250


def test_fail_gives_up_after_max_attempts():
    db = FakeDb()
    status = jobs.fail(db, {'id': 'job-1', 'attempts': 3, 'max_attempts': 3}, 'boom')
    assert status == 'error'
    assert db.updates[0]['values']['status'] == 'error'


def test_fail_permanent_error_is_not_retried():
    db = FakeDb()
    status = jobs.fail(
        db, {'id': 'job-1', 'attempts': 1, 'max_attempts': 3}, 'corrupt', retryable=False
    )
    assert status == 'error'


def test_extract_pages_rejects_non_pdf():
    with pytest.raises(PermanentError):
        documents.extract_pages(b'not a pdf at all', max_pages=10)
