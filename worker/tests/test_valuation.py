"""Valuation arithmetic, using the FFC 2025 numbers that extraction produced."""

from __future__ import annotations

import pytest

from ptw.documents import PermanentError
from ptw.valuation import Assumptions, compute_valuation, equity, resolve_shares


def fact(line_item: str, value: float, unit: str = 'PKR_000') -> dict:
    return {
        'id': f'fact-{line_item}',
        'line_item': line_item,
        'value': value,
        'unit': unit,
        'period_end': '2025-12-31',
        'period_kind': 'A',
        'statement': 'IS',
    }


FFC_FACTS = [
    fact('revenue', 432410443.0),
    fact('profit_after_tax', 73564267.0),
    fact('eps', 51.69, unit='PKR'),
    fact('share_capital', 14231086.0),
    fact('total_equity_and_liabilities', 437485133.0),
    fact('total_liabilities', 301901608.0),
    fact('dividends_paid', -70255954.0, unit='PKR_000'),
]


def values_of(facts: list[dict]) -> dict[str, float]:
    return {row['line_item']: float(row['value']) for row in facts}


def test_share_count_comes_from_share_capital_when_eps_agrees():
    facts = FFC_FACTS
    base = resolve_shares(values_of(facts), {row['line_item']: row for row in facts}, 10.0)
    assert base.source == 'share_capital/face_value'
    assert round(base.shares) == 1_423_108_600
    assert round(base.implied_eps or 0, 2) == 51.69


def test_wrong_face_value_falls_back_to_the_validated_eps():
    facts = FFC_FACTS
    base = resolve_shares(values_of(facts), {row['line_item']: row for row in facts}, 5.0)
    assert base.source == 'profit_after_tax/eps'
    assert round(base.shares) == round(73_564_267_000 / 51.69)


def test_equity_is_derived_from_the_balance_sheet_identity():
    assert equity(values_of(FFC_FACTS)) == 135_583_525.0


def test_three_methods_and_a_composite():
    result = compute_valuation(FFC_FACTS, price=576.35, assumptions=Assumptions())
    methods = [row['method'] for row in result['rows']]
    assert methods == ['earnings_power', 'ddm', 'book_value', 'composite']

    by_method = {row['method']: row for row in result['rows']}
    assert round(by_method['earnings_power']['fair_base'], 2) == round(51.69 / 0.16, 2)
    assert round(by_method['book_value']['fair_base'], 1) == round(
        135_583_525.0 * 1000 / 1_423_108_600 * 1.2, 1
    )

    composite = by_method['composite']
    assert composite['fair_low'] <= composite['fair_base'] <= composite['fair_high']
    # The range is the disagreement between methods, not the union of scenarios.
    assert composite['fair_low'] == min(row['fair_base'] for row in result['rows'][:-1])
    assert composite['fair_high'] == max(row['fair_base'] for row in result['rows'][:-1])


def test_composite_records_every_input_it_used():
    result = compute_valuation(FFC_FACTS, price=576.35, assumptions=Assumptions())
    composite = result['rows'][-1]
    assert composite['inputs']['shares'] == 1_423_108_600
    assert composite['inputs']['assumptions']['required_return'] == 0.16
    assert set(composite['inputs']['methods']) == {'earnings_power', 'ddm', 'book_value'}


def test_no_dividends_means_no_ddm_row():
    facts = [row for row in FFC_FACTS if row['line_item'] != 'dividends_paid']
    result = compute_valuation(facts, price=576.35, assumptions=Assumptions())
    assert 'ddm' not in [row['method'] for row in result['rows']]


def test_upside_uses_the_actual_price():
    result = compute_valuation(FFC_FACTS, price=576.35, assumptions=Assumptions())
    composite = result['rows'][-1]
    assert result['upside_pct'] == pytest.approx((composite['fair_base'] / 576.35 - 1) * 100)


def test_missing_profit_is_a_permanent_error():
    facts = [row for row in FFC_FACTS if row['line_item'] != 'profit_after_tax']
    with pytest.raises(PermanentError):
        compute_valuation(facts, price=None, assumptions=Assumptions())


def test_assumptions_change_the_range():
    cheap = compute_valuation(
        FFC_FACTS, price=576.35, assumptions=Assumptions(required_return=0.12)
    )['rows'][-1]['fair_base']
    dear = compute_valuation(
        FFC_FACTS, price=576.35, assumptions=Assumptions(required_return=0.20)
    )['rows'][-1]['fair_base']
    assert cheap > dear
