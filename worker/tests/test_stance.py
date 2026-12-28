"""The stance rule: arithmetic in, decision out, with the caveats first-class."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from ptw.config import Settings
from ptw.documents import PermanentError
from ptw.facts import latest_facts
from ptw.stance import RULE_MODEL, compute_all, compute_for_symbol, derive_stance
from ptw.valuation import handle_value

NOW = datetime.now(timezone.utc)


def composite(cases: list[float], base: float | None = None) -> list[dict[str, Any]]:
    middle = base if base is not None else sorted(cases)[len(cases) // 2]
    return [{'method': 'composite', 'fair_base': middle, 'inputs': {'cases': cases}}]


def test_no_valuation_is_watch_not_a_guess():
    stance = derive_stance('XYZ', price=100.0, valuations=[])
    assert (stance.stance, stance.confidence) == ('watch', None)
    assert 'ptw value XYZ' in stance.rationale


def test_the_reason_for_having_no_valuation_is_given():
    stance = derive_stance('XYZ', price=100.0, valuations=[], reason='it made a loss')
    assert 'it made a loss' in stance.rationale


def test_no_price_is_watch():
    stance = derive_stance('XYZ', price=None, valuations=composite([200.0] * 10))
    assert stance.stance == 'watch'
    assert 'no usable price' in stance.rationale


def test_failing_checks_outrank_a_cheap_price():
    stance = derive_stance(
        'XYZ', price=100.0, valuations=composite([500.0] * 10), check_statuses=['fail']
    )
    assert stance.stance == 'watch'
    assert 'cannot be trusted' in stance.rationale


def test_any_problem_with_the_inputs_blocks_a_cheap_price():
    stance = derive_stance(
        'XYZ', price=100.0, valuations=composite([200.0] * 10), problems=['shares were split']
    )
    assert (stance.stance, stance.confidence) == ('watch', None)
    assert 'shares were split' in stance.rationale


@pytest.mark.parametrize(
    ('cases', 'expected', 'confidence'),
    [
        ([150.0] * 8 + [100.0] * 2, 'buy', 80.0),
        ([60.0] * 8 + [100.0] * 2, 'sell', 80.0),
        ([100.0] * 6 + [150.0] * 2 + [60.0] * 2, 'hold', 60.0),
        # 70% is not enough, and the middle is too far from the price for a hold.
        ([150.0] * 7 + [100.0] * 3, 'watch', None),
        ([60.0] * 7 + [100.0] * 3, 'watch', None),
    ],
)
def test_a_stance_needs_most_cases_to_agree(cases, expected, confidence):
    stance = derive_stance('XYZ', price=100.0, valuations=composite(cases))
    assert (stance.stance, stance.confidence) == (expected, confidence)


def test_a_valuation_without_cases_must_be_recomputed():
    old = [{'method': 'composite', 'fair_base': 200.0, 'inputs': {}}]
    stance = derive_stance('XYZ', price=100.0, valuations=old)
    assert stance.stance == 'watch'
    assert 'ptw value XYZ' in stance.rationale


@pytest.mark.parametrize(('price', 'fair'), [(200.0, 68_812.0), (29.25, 0.01)])
def test_a_wild_gap_is_reported_as_a_unit_error(price, fair):
    stance = derive_stance('BANK', price=price, valuations=composite([fair] * 10))
    assert stance.stance == 'watch'
    assert 'unit error' in stance.rationale


class FilterDb:
    """Applies the PostgREST filters these queries use, so scoping is tested."""

    def __init__(self, **tables: list[dict[str, Any]]) -> None:
        self.tables = tables
        self.saved: list[dict[str, Any]] = []

    def select(
        self, table: str, columns: str = '*', *, order: str | None = None,
        limit: int | None = None, **filters: str,
    ) -> list[dict[str, Any]]:
        def matches(row: dict[str, Any]) -> bool:
            for column, condition in filters.items():
                if condition.startswith('eq.'):
                    if str(row.get(column)) != condition[3:]:
                        return False
                elif condition.startswith('gt.'):
                    if not str(row.get(column)) > condition[3:]:
                        return False
                elif condition.startswith('not.in.('):
                    if str(row.get(column)) in condition[8:-1].split(','):
                        return False
                else:
                    raise AssertionError(f'unsupported filter {condition}')
            return True

        return [row for row in self.tables.get(table, []) if matches(row)][:limit]

    select_all = select

    def delete(self, table: str, filters: dict[str, str]) -> None:
        gone = self.select(table, **filters)
        self.tables[table] = [row for row in self.tables.get(table, []) if row not in gone]

    def insert(self, table: str, row: dict[str, Any], **kwargs: Any) -> list[Any]:
        self.saved.append(row)
        return []


def fact(item: str, document: str = 'new', period: str = '2025-12-31', **extra: Any) -> dict:
    return {
        'id': f'{document}-{item}',
        'user_id': 'u',
        'company_symbol': 'XYZ',
        'line_item': item,
        'value': 1.0,
        'unit': 'PKR_000',
        'period_end': period,
        'period_kind': 'A',
        'source_document_id': document,
        'verification': 'auto',
        **extra,
    }


def valuation(as_of: str, fair_base: float) -> dict:
    return {
        'user_id': 'u', 'company_symbol': 'XYZ', 'as_of': as_of, 'method': 'composite',
        'fair_low': fair_base - 1, 'fair_base': fair_base, 'fair_high': fair_base + 1,
        'inputs': {'cases': [fair_base] * 10, 'shares': 100.0},
    }


def price(value: float = 100.0, symbol: str = 'XYZ', age_days: int = 0) -> dict:
    updated = (NOW - timedelta(days=age_days)).isoformat()
    return {'symbol': symbol, 'price': value, 'updated_at': updated}


def published(**extra: Any) -> dict:
    """A PSX page that agrees with `fact()` for EPS and profit."""
    return {
        'symbol': 'XYZ', 'shares': 100, 'annual': {'2025': {'eps': 1.0, 'profit': 1.0}},
        'quarters': ['Q1 2026'], 'fetched_at': NOW.isoformat(), **extra,
    }


def valued_db(**tables: Any) -> FilterDb:
    return FilterDb(**{
        'facts': [fact('profit_after_tax'), fact('eps', unit='PKR')],
        'valuations': [valuation('2025-12-31', 200.0)],
        'stock_prices': [price()],
        'company_reference': [published()],
        **tables,
    })


def check(document: str, status: str) -> dict:
    return {'user_id': 'u', 'document_id': document, 'status': status}


def test_rejected_facts_are_not_used():
    db = FilterDb(facts=[fact('profit_after_tax'), fact('eps', verification='rejected')])
    facts, _period = latest_facts(db, 'u', 'XYZ')
    assert [row['line_item'] for row in facts] == ['profit_after_tax']


def test_facts_come_from_a_single_filing():
    db = FilterDb(
        facts=[
            fact('total_assets', 'a'), fact('share_capital', 'a'), fact('eps', 'a'),
            fact('profit_after_tax', 'b'), fact('eps', 'b'),
        ]
    )
    facts, period = latest_facts(db, 'u', 'XYZ')
    assert period['document_id'] == 'b'
    assert {row['source_document_id'] for row in facts} == {'b'}


def test_only_the_valued_filing_decides_whether_checks_pass():
    tables = {
        'facts': [
            fact('profit_after_tax'), fact('eps', unit='PKR'),
            fact('profit_after_tax', 'old', '2024-12-31'),
        ],
    }
    old_fails = valued_db(**tables, document_checks=[check('old', 'fail'), check('new', 'pass')])
    assert compute_for_symbol(old_fails, 'u', 'XYZ').stance == 'buy'
    assert old_fails.saved[0]['model'] == RULE_MODEL

    new_fails = valued_db(**tables, document_checks=[check('old', 'pass'), check('new', 'fail')])
    assert compute_for_symbol(new_fails, 'u', 'XYZ').stance == 'watch'


def test_a_valuation_for_another_period_is_ignored():
    """One built on a misread nine-month report would otherwise be the newest."""
    db = valued_db(valuations=[valuation('2026-03-31', 10.0), valuation('2025-12-31', 200.0)])
    assert compute_for_symbol(db, 'u', 'XYZ').fair_base == 200.0


def test_rejecting_the_profit_withdraws_the_old_valuation_and_stance():
    db = FilterDb(
        facts=[fact('profit_after_tax', verification='rejected'), fact('eps')],
        valuations=[valuation('2025-12-31', 200.0)],
        stock_prices=[price()],
    )
    settings = Settings(supabase_url='', service_key='')
    with pytest.raises(PermanentError, match='no profit'):
        handle_value(db, settings, {'payload': {'symbol': 'XYZ', 'requestedBy': 'u'}})
    assert db.tables['valuations'] == []
    assert db.saved[-1]['stance'] == 'watch'


def test_a_symbol_that_lost_its_facts_is_revisited():
    db = FilterDb(
        holding_ai_stances=[
            {'user_id': 'u', 'symbol': 'GONE', 'model': None},
            {'user_id': 'u', 'symbol': 'AIONLY', 'model': 'deepseek-chat'},
        ],
        valuations=[{**valuation('2026-03-31', 10.0), 'company_symbol': 'GONE'}],
        stock_prices=[price(symbol='GONE')],
    )
    results = compute_all(db, Settings(supabase_url='', service_key=''), 'u')
    assert [(row.symbol, row.stance) for row in results] == [('GONE', 'watch')]


def test_an_old_price_blocks_the_stance():
    stance = compute_for_symbol(valued_db(stock_prices=[price(age_days=8)]), 'u', 'XYZ')
    assert stance.stance == 'watch'
    assert 'its price is from' in stance.rationale


def test_figures_never_confirmed_against_psx_block_the_stance():
    stance = compute_for_symbol(valued_db(company_reference=[]), 'u', 'XYZ')
    assert stance.stance == 'watch'
    assert 'not been confirmed against PSX' in stance.rationale


def test_a_loss_maker_says_so():
    db = valued_db(
        facts=[fact('profit_after_tax', value=-1.0), fact('eps', value=-1.0, unit='PKR')],
        valuations=[],
    )
    stance = compute_for_symbol(db, 'u', 'XYZ')
    assert stance.stance == 'watch'
    assert 'was a loss' in stance.rationale
