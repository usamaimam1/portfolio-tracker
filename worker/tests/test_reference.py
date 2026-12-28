"""The PSX cross-check: what the page says, and when it should block a stance."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
import requests

from ptw import reference
from ptw.reference import parse_company_page, problems

NOW = datetime(2026, 12, 28, tzinfo=timezone.utc)


def table(name: str, headings: list[str], rows: dict[str, list[str]]) -> str:
    head = ''.join(f'<th class="right">{h}</th>' for h in headings)
    body = ''.join(
        f'<tr><td>{label}</td>'
        + ''.join(f'<td class="right"><span class="">{c}</span></td>' for c in cells)
        + '</tr>'
        for label, cells in rows.items()
    )
    return (
        f'<div class="tabs__panel" data-name="{name}"><table><tr><th></th>{head}</tr>'
        f'{body}</table></div>'
    )


PAGE = (
    '<div class="stats_label">Shares</div><div class="stats_value">399,031,894</div>'
    '<div id="financials">'
    + table('Annual', ['2026', '2025'], {
        'Sales': ['63,755,236', '52,108,997'],
        'Profit after Taxation': ['7,840,789', '(6,372,928)'],
        'EPS': ['19.65', '(15.97)'],
    })
    + table('Quarterly', ['Q1 2027', 'Q3 2026'], {'EPS': ['2.46', '15.62']})
    + '</div>'
)

FACTS = [
    {'line_item': 'revenue', 'value': 63_755_236.0, 'unit': 'PKR_000'},
    {'line_item': 'profit_after_tax', 'value': 7_840_789.0, 'unit': 'PKR_000'},
    {'line_item': 'eps', 'value': 19.65, 'unit': 'PKR'},
]


def row(**changes: Any) -> dict[str, Any]:
    return {**parse_company_page(PAGE), 'fetched_at': NOW.isoformat(), **changes}


def found(facts: list[dict] = FACTS, *, year: int = 2026, shares: float | None = 399_031_894.0,
          **changes: Any) -> str:
    return '; '.join(problems(row(**changes), facts=facts, year=year, shares=shares, now=NOW))


def test_the_page_is_read_with_brackets_as_negatives():
    parsed = parse_company_page(PAGE)
    assert parsed['shares'] == 399_031_894
    assert parsed['annual']['2026'] == {'sales': 63_755_236, 'profit': 7_840_789, 'eps': 19.65}
    assert parsed['annual']['2025']['eps'] == -15.97
    assert parsed['quarters'] == ['Q1 2027', 'Q3 2026']


def test_a_page_without_financials_gives_nothing():
    assert parse_company_page('<html></html>') == {
        'shares': None, 'annual': {}, 'quarterly': {}, 'quarters': [],
    }


def test_matching_figures_raise_nothing():
    assert found() == ''


def test_a_split_is_caught_by_the_share_count():
    assert 'split' in found(shares=199_515_947.0)


@pytest.mark.parametrize('factor', [1000, 0.001])
def test_a_wild_share_count_is_called_a_units_mistake(factor):
    message = found(shares=399_031_894.0 * factor)
    assert 'units mistake' in message
    assert 'split' not in message


@pytest.mark.parametrize('item', ['revenue', 'profit_after_tax', 'eps'])
def test_a_figure_that_differs_from_psx_is_reported(item):
    facts = [{**f, 'value': f['value'] * 1.05} if f['line_item'] == item else f for f in FACTS]
    assert '2026 is' in found(facts)


def test_no_comparison_is_not_a_pass():
    assert 'EPS could not be confirmed' in found(FACTS[:2])
    assert 'share count could not be confirmed' in found(shares=None)
    assert 'no 2022 results' in found(year=2022)


def test_newer_results_make_the_figures_old():
    assert 'full-year 2026 results are out' in found(year=2025)
    assert '2 newer quarters' in found(quarters=['Q2 2027', 'Q1 2027', 'Q3 2026'])


def test_an_old_or_missing_copy_confirms_nothing():
    old = (NOW - timedelta(days=8)).isoformat()
    assert 'not been confirmed' in found(fetched_at=old)
    assert problems(None, facts=FACTS, year=2026, shares=1.0, now=NOW)


class Session:
    def __init__(self, error: Exception | None = None) -> None:
        self.calls = 0
        self.error = error

    def get(self, url: str, **kwargs: Any) -> Any:
        self.calls += 1
        if self.error:
            raise self.error
        response = requests.Response()
        response.status_code = 200
        response._content = PAGE.encode()
        return response


class OneRowDb:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows
        self.saved: list[dict[str, Any]] = []

    def select(self, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        return self.rows

    def insert(self, table: str, row: dict[str, Any], **kwargs: Any) -> None:
        self.saved.append(row)


def test_a_recent_copy_is_not_fetched_again():
    session = Session()
    fresh = {
        'fetched_at': datetime.now(timezone.utc).isoformat(), 'quarterly': {'Q1 2027': {}},
    }
    reference.refresh(OneRowDb([fresh]), session, 'MTL')
    assert session.calls == 0

    reference.refresh(OneRowDb([{**fresh, 'quarterly': {}}]), session, 'MTL')
    assert session.calls == 1  # stored before quarterly figures were kept


def test_a_fetched_page_is_stored_and_a_failure_is_not_fatal():
    db = OneRowDb([])
    reference.refresh(db, Session(), 'MTL')
    assert db.saved[0]['symbol'] == 'MTL'
    reference.refresh(db, Session(requests.ConnectionError('down')), 'MTL')
    assert len(db.saved) == 1
