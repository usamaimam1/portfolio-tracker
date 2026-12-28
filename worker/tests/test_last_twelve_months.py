"""Valuing on the last 12 months: full year + year to date - last year to date."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest

from ptw import extract, reference
from ptw.config import Settings
from ptw.documents import PermanentError
from ptw.facts import valuation_basis
from ptw.stance import compute_for_symbol
from ptw.valuation import handle_value, last_twelve_months

from .test_extract_quarters import INTERLEAVED, QUARTER_FIRST, read
from .test_stance import FilterDb

NOW = datetime.now(timezone.utc)
SETTINGS = Settings(supabase_url='', service_key='')
JOB = {'payload': {'symbol': 'XYZ', 'requestedBy': 'u'}}


class SavingDb(FilterDb):
    """Keeps what is inserted, so a stance can read the valuation just written."""

    def insert(self, table: str, row: Any, **kwargs: Any) -> list[Any]:
        rows = row if isinstance(row, list) else [row]
        self.tables[table] = [*self.tables.get(table, []), *rows]
        return super().insert(table, row, **kwargs)


def annual(item: str, value: float, unit: str = 'PKR_000') -> dict:
    return {
        'id': f'annual-{item}', 'user_id': 'u', 'company_symbol': 'XYZ', 'line_item': item,
        'value': value, 'unit': unit, 'period_end': '2025-06-30', 'period_kind': 'A',
        'source_document_id': 'annual', 'verification': 'auto',
    }


# 1,000 shares; Rs 10 a share earned and Rs 6 paid out.
ANNUAL = [
    annual('profit_after_tax', 10.0), annual('eps', 10.0, 'PKR'), annual('revenue', 100.0),
    annual('share_capital', 10.0), annual('total_equity', 50.0), annual('dividends_paid', -6.0),
]


def interim(**extra: Any) -> dict:
    figures = {
        'profit_after_tax': {'current': 9_000.0, 'prior': 7_000.0},
        'eps': {'current': 9.0, 'prior': 7.0},
        'revenue': {'current': 80_000.0, 'prior': 70_000.0},
        'dividends_paid': {'current': -5_000.0, 'prior': -4_000.0},
        'total_equity': {'current': 55_000.0},
    }
    return {
        'user_id': 'u', 'document_id': 'interim', 'company_symbol': 'XYZ',
        'period_end': '2026-03-31', 'months': 9, 'figures': {**figures, **extra.pop('figures', {})},
        **extra,
    }


def rolled(row: dict) -> dict[str, float]:
    return {f['line_item']: f['value'] for f in last_twelve_months(ANNUAL, row, 10.0)}


def published(**extra: Any) -> dict:
    quarter = {'sales': 80 / 3, 'profit': 3.0, 'eps': 3.0}
    return {
        'symbol': 'XYZ', 'shares': 1_000, 'fetched_at': NOW.isoformat(),
        'annual': {'2025': {'sales': 100.0, 'profit': 10.0, 'eps': 10.0}},
        'quarterly': {f'Q{n} 2026': quarter for n in (1, 2, 3)},
        'quarters': ['Q3 2026', 'Q2 2026', 'Q1 2026'], **extra,
    }


def database(**tables: Any) -> SavingDb:
    return SavingDb(**{
        'facts': ANNUAL,
        'year_to_date': [interim()],
        'stock_prices': [{'symbol': 'XYZ', 'price': 100.0, 'updated_at': NOW.isoformat()}],
        'company_reference': [published()],
        **tables,
    })


def test_the_overlapping_months_are_replaced():
    values = rolled(interim())
    assert values['profit_after_tax'] == 12_000
    assert values['revenue'] == 110_000
    assert values['eps'] == 12
    assert values['dividends_paid'] == -7_000
    assert values['total_equity'] == 55_000


def test_a_split_since_the_year_end_uses_the_new_share_count():
    values = rolled(interim(figures={'eps': {'current': 4.5, 'prior': 3.5}}))
    assert values['eps'] == 6  # 12,000 over 2,000 shares


def test_a_small_new_issue_is_not_lost_in_a_tolerance():
    values = rolled(interim(figures={'eps': {'current': 8.91, 'prior': 7.0}}))
    assert values['eps'] == pytest.approx(12_000 / (9_000 / 8.91))


def test_an_eps_too_small_to_divide_by_keeps_the_annual_share_count():
    figures = {
        'profit_after_tax': {'current': 40.0, 'prior': 7_000.0},
        'eps': {'current': 0.04, 'prior': 7.0},
    }
    assert rolled(interim(figures=figures))['eps'] == pytest.approx(3.04)


def test_dividends_are_left_out_when_this_years_were_not_read():
    row = interim()
    del row['figures']['dividends_paid']
    assert 'dividends_paid' not in rolled(row)


@pytest.mark.parametrize(
    ('row', 'uses_interim'),
    [
        (interim(), True),
        # Covers only the last quarter: six months in between would be missing.
        (interim(months=3), False),
        # From before the year end, or a year too late.
        (interim(period_end='2025-03-31'), False),
        (interim(period_end='2027-03-31'), False),
    ],
)
def test_the_interim_report_must_follow_on_from_the_full_year(row, uses_interim):
    _facts, period = valuation_basis(database(year_to_date=[row]), 'u', 'XYZ')
    assert bool(period['interim']) is uses_interim
    assert period['period_end'] == ('2026-03-31' if uses_interim else '2025-06-30')


def test_the_newest_usable_interim_report_is_chosen():
    older = interim(document_id='h1', period_end='2025-12-31', months=6)
    _facts, period = valuation_basis(database(year_to_date=[older, interim()]), 'u', 'XYZ')
    assert period['documents'] == ['annual', 'interim']


def test_an_interim_report_whose_profit_was_rejected_is_not_used():
    rejected = {
        **annual('profit_after_tax', 3.0), 'period_kind': 'Q', 'period_end': '2026-03-31',
        'source_document_id': 'interim', 'verification': 'rejected',
    }
    _facts, period = valuation_basis(database(facts=[*ANNUAL, rejected]), 'u', 'XYZ')
    assert period['interim'] is None


def test_the_valuation_and_stance_use_the_same_twelve_months(monkeypatch):
    monkeypatch.setattr(reference, 'refresh', lambda *args: None)
    db = database(valuations=[{
        'user_id': 'u', 'company_symbol': 'XYZ', 'as_of': '2026-06-30', 'method': 'composite',
    }])
    result = handle_value(db, SETTINGS, JOB)

    assert (result['asOf'], result['eps']) == ('2026-03-31', 12.0)
    rows = db.tables['valuations']
    assert {row['as_of'] for row in rows} == {'2026-03-31'}  # the later one is gone
    assert all(row['notes'].startswith('last 12 months to 2026-03-31') for row in rows)
    assert rows[0]['inputs']['basis']['documents'] == ['annual', 'interim']

    stance = compute_for_symbol(db, 'u', 'XYZ')
    assert stance.fair_base == pytest.approx(result['fairBase'])
    assert 'Not safe to act' not in stance.rationale


def test_a_failed_check_on_either_report_blocks_the_stance(monkeypatch):
    monkeypatch.setattr(reference, 'refresh', lambda *args: None)
    db = database(
        document_checks=[{'user_id': 'u', 'document_id': 'interim', 'status': 'fail'}]
    )
    handle_value(db, SETTINGS, JOB)
    assert 'accounting check' in compute_for_symbol(db, 'u', 'XYZ').rationale


def test_a_loss_over_the_last_twelve_months_is_not_valued():
    db = database(year_to_date=[interim(figures={
        'profit_after_tax': {'current': -9_000.0, 'prior': 7_000.0},
        'eps': {'current': -9.0, 'prior': 7.0},
    })])
    with pytest.raises(PermanentError, match='no positive earnings'):
        handle_value(db, SETTINGS, JOB)
    assert 'last 12 months were a loss' in compute_for_symbol(db, 'u', 'XYZ').rationale


def problems(row: dict | None = None, **changes: Any) -> str:
    return '; '.join(reference.problems(
        published(**changes), facts=ANNUAL, year=2025, shares=1_000.0, now=NOW,
        interim=row or interim(),
    ))


def test_the_year_to_date_is_checked_against_the_sum_of_psx_quarters():
    assert problems() == ''
    low = interim(figures={'profit_after_tax': {'current': 8_000.0, 'prior': 7_000.0}})
    assert 'profit for the first 9 months of 2026' in problems(low)
    assert 'could not be confirmed' in problems(quarterly={})


def test_only_quarters_after_the_interim_report_count_as_newer():
    newer = ['Q2 2027', 'Q1 2027', 'Q3 2026']
    assert '2 newer quarters' in problems(quarters=newer)
    assert problems(quarters=newer[1:]) == ''


def test_an_eps_from_before_a_split_does_not_block():
    split = {'2025': {'sales': 100.0, 'profit': 10.0, 'eps': 5.0}}
    assert problems(annual=split) == ''


@pytest.mark.parametrize(
    ('text', 'months', 'current', 'prior'),
    [(QUARTER_FIRST, 6, 9_617_732, 6_620_835), (INTERLEAVED, 9, 8_355_310, 5_518_961)],
)
def test_year_to_date_columns_are_read(text, months, current, prior):
    to_date = read(text).year_to_date
    assert to_date['months'] == months
    profit = to_date['figures']['profit_after_tax']
    assert (profit['current'], profit['prior']) == (current * 1000, prior * 1000)


def test_a_report_that_names_both_six_and_nine_months_is_not_guessed():
    assert extract.months_covered('Half year and nine months ended') is None


def test_cash_flow_rows_with_other_than_two_columns_are_skipped():
    assert extract.two_columns('Dividends paid (5,323)', 'CF') == {}
    assert extract.two_columns('Dividends paid 1,111 2,222 3,333', 'CF') == {}
    assert extract.two_columns('Dividends paid (12,207,466) -', 'CF') == {
        'dividends_paid': (-12_207_466.0, 0.0)
    }
