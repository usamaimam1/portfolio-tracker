"""Re-extraction must not throw away a reviewer's verification."""

from __future__ import annotations

from typing import Any

import pytest

from ptw.documents import PermanentError, handle_extract, merge_facts
from ptw.memos import upsert_claims


class FakeDb:
    def __init__(self, rows: dict[str, list[dict[str, Any]]] | None = None) -> None:
        self.rows = rows or {}
        self.inserts: list[dict[str, Any]] = []
        self.updates: list[dict[str, Any]] = []
        self.deletes: list[dict[str, Any]] = []

    def select(self, table: str, columns: str = '*', **filters: Any) -> list[dict[str, Any]]:
        return self.rows.get(table, [])

    def insert(self, table: str, rows: Any, **kwargs: Any) -> list[dict[str, Any]]:
        self.inserts.append({'table': table, 'rows': rows, **kwargs})
        return []

    def update(self, table: str, filters: dict[str, str], values: dict[str, Any]) -> list[Any]:
        self.updates.append({'table': table, 'filters': filters, 'values': values})
        return []

    def delete(self, table: str, filters: dict[str, str]) -> None:
        self.deletes.append({'table': table, 'filters': filters})


def fact(
    line_item: str, value: float, verification: str = 'auto', fact_id: str | None = None
) -> dict:
    return {
        'id': fact_id or f'fact-{line_item}',
        'statement': 'IS',
        'line_item': line_item,
        'period_end': '2025-12-31',
        'period_kind': 'A',
        'value': value,
        'verification': verification,
    }


def extracted(line_item: str, value: float) -> dict:
    return {
        'company_symbol': 'FFC',
        'period_end': '2025-12-31',
        'period_kind': 'A',
        'statement': 'IS',
        'line_item': line_item,
        'value': value,
        'unit': 'PKR_000',
        'verification': 'auto',
    }


def test_unchanged_verified_fact_keeps_its_flag():
    db = FakeDb({'facts': [fact('revenue', 100.0, 'verified')]})
    kept, reset, removed = merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 100.0)])

    assert (kept, reset, removed) == (1, 0, 0)
    assert db.updates == []


def test_value_change_reopens_a_verified_fact():
    db = FakeDb({'facts': [fact('revenue', 100.0, 'verified')]})
    kept, reset, removed = merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 200.0)])

    assert reset == 1
    assert kept == 0
    assert db.updates[0]['values']['verification'] == 'needs_review'
    assert db.updates[0]['values']['verified_by'] is None


def test_value_change_reopens_a_rejected_fact():
    """Rejected facts are left out of valuations, so a corrected one needs another look."""
    db = FakeDb({'facts': [fact('revenue', 100.0, 'rejected')]})
    merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 200.0)])
    assert db.updates[0]['values']['verification'] == 'needs_review'


def test_reextracting_an_unsupported_report_removes_its_old_facts():
    page = (
        'Condensed Interim Statement of Profit or Loss\n'
        'For the nine months ended March 31, 2026\n'
        'Profit after taxation 500,000 400,000'
    )
    db = FakeDb(
        {
            'documents': [{'id': 'doc-1', 'symbol': 'XYZ', 'parse_state': 'extracted'}],
            'document_pages': [{'page_no': 1, 'text': page}],
            'facts': [fact('profit_after_tax', 500_000.0)],
        }
    )
    job = {'payload': {'documentId': 'doc-1', 'requestedBy': 'user-1'}}
    with pytest.raises(PermanentError, match='year-to-date'):
        handle_extract(db, None, job)

    assert [row['table'] for row in db.deletes] == [
        'year_to_date', 'facts', 'document_checks',
    ]
    assert 'year-to-date' in db.updates[0]['values']['parse_error']


def test_unverified_facts_are_not_reopened():
    db = FakeDb({'facts': [fact('revenue', 100.0, 'auto')]})
    kept, reset, _removed = merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 200.0)])
    assert (kept, reset) == (0, 0)
    assert db.updates == []


def test_removed_fact_is_deleted():
    db = FakeDb({'facts': [fact('revenue', 100.0), fact('eps', 5.0)]})
    _kept, _reset, removed = merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 100.0)])

    assert removed == 1
    assert 'in.(fact-eps)' in db.deletes[0]['filters']['id']


def test_insert_never_sends_the_verification_column():
    """If it did, the merge would overwrite a verified row with 'auto'."""
    db = FakeDb({'facts': [fact('revenue', 100.0, 'verified')]})
    merge_facts(db, 'doc-1', 'user-1', [extracted('revenue', 100.0)])

    payload = db.inserts[0]['rows'][0]
    assert 'verification' not in payload
    assert db.inserts[0]['merge_duplicates'] is True
    assert db.inserts[0]['on_conflict'].startswith('user_id,company_symbol')


def test_claims_keep_their_verification_when_the_text_survives():
    db = FakeDb(
        {
            'claims': [
                {'id': 'claim-1', 'claim': 'FFC pays well', 'verification': 'verified'},
                {'id': 'claim-2', 'claim': 'Old claim', 'verification': 'auto'},
            ]
        }
    )
    new_claims = [
        {'claim': 'FFC pays well', 'stance': 'bullish', 'verification': 'auto'},
        {'claim': 'A new claim', 'stance': 'neutral', 'verification': 'auto'},
    ]
    kept, removed = upsert_claims(db, 'doc-1', 'user-1', new_claims, 'deepseek-chat')

    assert kept == 1
    assert removed == 1
    assert 'in.(claim-2)' in db.deletes[0]['filters']['id']
    assert all('verification' not in row for row in db.inserts[0]['rows'])
