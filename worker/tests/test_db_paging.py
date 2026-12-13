"""Paging past PostgREST's silent 1000-row cap."""

from __future__ import annotations

from ptw.db import Db


class Settings:
    supabase_url = 'http://127.0.0.1:54321'
    service_role_key = 'test'


def make_db(pages: list[list[dict]]) -> Db:
    db = Db(Settings())
    calls: list[dict] = []

    def fake_select(table, columns='*', *, order=None, limit=None, offset=None, **filters):
        calls.append({'table': table, 'limit': limit, 'offset': offset, 'filters': filters})
        index = len(calls) - 1
        return pages[index] if index < len(pages) else []

    db.select = fake_select  # type: ignore[method-assign]
    db.calls = calls  # type: ignore[attr-defined]
    return db


def test_select_all_pages_until_a_short_page():
    db = make_db([[{'id': 1}, {'id': 2}], [{'id': 3}]])
    rows = db.select_all('facts', 'id', page=2)

    assert rows == [{'id': 1}, {'id': 2}, {'id': 3}]
    assert [call['offset'] for call in db.calls] == [0, 2]
    assert all(call['limit'] == 2 for call in db.calls)


def test_select_all_stops_after_one_full_then_empty_page():
    db = make_db([[{'id': 1}, {'id': 2}], []])
    assert db.select_all('documents', 'id', page=2) == [{'id': 1}, {'id': 2}]
    assert len(db.calls) == 2


def test_select_all_passes_filters_through():
    db = make_db([[]])
    db.select_all('documents', 'id', symbol='eq.FFC')
    assert db.calls[0]['filters'] == {'symbol': 'eq.FFC'}
