"""The stance rule: arithmetic in, decision out, with the caveats first-class."""

from __future__ import annotations

from typing import Any

import pytest

from ptw.config import Settings
from ptw.documents import PermanentError
from ptw.facts import latest_facts
from ptw.stance import RULE_MODEL, compute_all, compute_for_symbol, derive_stance
from ptw.valuation import handle_value

VALUATIONS = [
    {'method': 'earnings_power', 'fair_low': 287.0, 'fair_base': 323.0, 'fair_high': 369.0},
    {'method': 'ddm', 'fair_low': 366.0, 'fair_base': 471.0, 'fair_high': 654.0},
    {'method': 'book_value', 'fair_low': 97.0, 'fair_base': 114.0, 'fair_high': 131.0},
    {'method': 'composite', 'fair_low': 114.0, 'fair_base': 302.0, 'fair_high': 471.0},
]


def test_no_valuation_is_watch_not_a_guess():
    stance = derive_stance('XYZ', price=100.0, valuations=[])
    assert stance.stance == 'watch'
    assert 'ptw value XYZ' in stance.rationale
    assert stance.confidence <= 10


def test_no_price_is_watch():
    stance = derive_stance('XYZ', price=None, valuations=VALUATIONS)
    assert stance.stance == 'watch'
    assert 'no usable price' in stance.rationale


def test_failing_checks_outrank_a_cheap_price():
    valuations = [{**VALUATIONS[-1], 'fair_base': 500.0}]
    stance = derive_stance('XYZ', price=100.0, valuations=valuations, check_statuses=['fail'])
    assert stance.stance == 'watch'
    assert 'cannot be trusted' in stance.rationale


def test_discount_buys():
    stance = derive_stance('XYZ', price=200.0, valuations=VALUATIONS, check_statuses=['pass'])
    assert stance.stance == 'buy'
    assert stance.band == 'deep discount'
    assert 60 <= stance.confidence <= 95


def test_premium_sells():
    stance = derive_stance('XYZ', price=576.35, valuations=VALUATIONS, check_statuses=['pass'])
    assert stance.stance == 'sell'
    assert '-47' in stance.rationale


def test_fair_value_holds():
    stance = derive_stance('XYZ', price=300.0, valuations=VALUATIONS)
    assert stance.stance == 'hold'
    assert stance.band == 'near fair value'


def test_a_thousand_fold_gap_is_reported_as_a_unit_error():
    valuations = [
        {'method': 'composite', 'fair_low': 1.0, 'fair_base': 68_812.0, 'fair_high': 1.0}
    ]
    stance = derive_stance('BANK', price=200.0, valuations=valuations)
    assert stance.stance == 'watch'
    assert 'unit error' in stance.rationale


def test_a_near_zero_fair_value_is_also_a_unit_error():
    valuations = [
        {'method': 'composite', 'fair_low': 0.01, 'fair_base': 0.01, 'fair_high': 0.01}
    ]
    stance = derive_stance('BANK', price=29.25, valuations=valuations)
    assert stance.stance == 'watch'
    assert 'unit error' in stance.rationale


def test_a_degenerate_range_lowers_confidence():
    wide = derive_stance('XYZ', price=200.0, valuations=VALUATIONS)
    single = [
        {'method': 'composite', 'fair_low': 500.0, 'fair_base': 500.0, 'fair_high': 500.0}
    ]
    narrow = derive_stance('XYZ', price=200.0, valuations=single)
    assert narrow.confidence < wide.confidence


def test_buy_and_sell_bands_are_asymmetric_at_the_edge():
    just_under = derive_stance(
        'XYZ',
        price=100.0,
        valuations=[{'method': 'composite', 'fair_low': 90, 'fair_base': 109.9, 'fair_high': 120}],
    )
    assert just_under.stance == 'hold'

    just_over = derive_stance(
        'XYZ',
        price=100.0,
        valuations=[{'method': 'composite', 'fair_low': 90, 'fair_base': 110.1, 'fair_high': 120}],
    )
    assert just_over.stance == 'buy'


def test_a_loss_maker_is_not_a_buy_on_book_value_alone():
    valuations = [
        {'method': 'book_value', 'fair_low': 100, 'fair_base': 120.0, 'fair_high': 140},
        {'method': 'composite', 'fair_low': 120, 'fair_base': 120.0, 'fair_high': 120},
    ]
    stance = derive_stance('XYZ', price=60.0, valuations=valuations, check_statuses=['pass'])
    assert stance.stance == 'watch'
    assert 'no positive earnings' in stance.rationale


def test_the_composite_is_not_counted_as_a_method():
    stance = derive_stance('XYZ', price=200.0, valuations=VALUATIONS)
    assert '3 valuation method(s)' in stance.rationale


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
    }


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
        'facts': [fact('profit_after_tax'), fact('profit_after_tax', 'old', '2024-12-31')],
        'valuations': [valuation('2025-12-31', 200.0)],
        'stock_prices': [{'symbol': 'XYZ', 'price': 100.0}],
    }
    old_fails = FilterDb(**tables, document_checks=[check('old', 'fail'), check('new', 'pass')])
    assert compute_for_symbol(old_fails, 'u', 'XYZ').stance == 'buy'
    assert old_fails.saved[0]['model'] == RULE_MODEL

    new_fails = FilterDb(**tables, document_checks=[check('old', 'pass'), check('new', 'fail')])
    assert compute_for_symbol(new_fails, 'u', 'XYZ').stance == 'watch'


def test_a_valuation_for_another_period_is_ignored():
    """One built on a misread nine-month report would otherwise be the newest."""
    db = FilterDb(
        facts=[fact('profit_after_tax')],
        valuations=[valuation('2026-03-31', 10.0), valuation('2025-12-31', 200.0)],
        stock_prices=[{'symbol': 'XYZ', 'price': 100.0}],
    )
    assert compute_for_symbol(db, 'u', 'XYZ').fair_base == 200.0


def test_rejecting_the_profit_withdraws_the_old_valuation_and_stance():
    db = FilterDb(
        facts=[fact('profit_after_tax', verification='rejected'), fact('eps')],
        valuations=[valuation('2025-12-31', 200.0)],
        stock_prices=[{'symbol': 'XYZ', 'price': 100.0}],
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
        stock_prices=[{'symbol': 'GONE', 'price': 100.0}],
    )
    results = compute_all(db, Settings(supabase_url='', service_key=''), 'u')
    assert [(row.symbol, row.stance) for row in results] == [('GONE', 'watch')]
