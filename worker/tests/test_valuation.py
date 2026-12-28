"""Valuation arithmetic, using the FFC 2025 numbers that extraction produced."""

from __future__ import annotations

import pytest

from ptw.documents import PermanentError
from ptw.valuation import Assumptions, compute_valuation, equity, in_rupees, resolve_shares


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


def rupees_of(facts: list[dict]) -> dict[str, float]:
    return {row['line_item']: in_rupees(row) for row in facts}


def test_share_count_comes_from_share_capital_when_eps_agrees():
    facts = FFC_FACTS
    base = resolve_shares(rupees_of(facts), 10.0)
    assert base.source == 'share_capital/face_value'
    assert round(base.shares) == 1_423_108_600
    assert round(base.implied_eps or 0, 2) == 51.69


def test_wrong_face_value_falls_back_to_the_validated_eps():
    facts = FFC_FACTS
    base = resolve_shares(rupees_of(facts), 5.0)
    assert base.source == 'profit_after_tax/eps'
    assert round(base.shares) == round(73_564_267_000 / 51.69)


def test_equity_is_derived_from_the_balance_sheet_identity():
    assert equity(values_of(FFC_FACTS)) == 135_583_525.0


def test_growth_is_paid_for_out_of_earnings():
    """FFC earns 54% on equity, so 6% growth costs 11% of its profit."""
    result = compute_valuation(
        FFC_FACTS, price=576.35, assumptions=Assumptions(return_spread=0, growth_spread=0)
    )
    earnings = result['rows'][0]
    roe = 73_564_267 / 135_583_525
    expected = 51.69 * (1 - 0.06 / roe) * 1.06 / (0.17 - 0.06)
    assert earnings['method'] == 'earnings_power'
    assert earnings['fair_base'] == pytest.approx(expected)


def test_growth_a_company_cannot_fund_is_not_counted():
    """At a 4% return on equity, assuming 6% growth would invent value."""
    facts = [
        {**row, 'value': 1_800_000_000.0 + 301_901_608.0}
        if row['line_item'] == 'total_equity_and_liabilities' else row
        for row in FFC_FACTS
    ]
    result = compute_valuation(
        facts, price=576.35, assumptions=Assumptions(return_spread=0, growth_spread=0)
    )
    assert result['rows'][0]['fair_base'] == pytest.approx(51.69 / 0.17)


def test_dividends_cannot_exceed_what_growth_leaves_affordable():
    """FFC pays out 95%; growing 6% as well would need more than it earns."""
    rows = {
        row['method']: row
        for row in compute_valuation(FFC_FACTS, price=None, assumptions=Assumptions())['rows']
    }
    assert rows['ddm']['fair_high'] <= rows['earnings_power']['fair_high'] + 0.01


def test_a_small_dividend_is_not_used_to_value_a_company():
    facts = [
        {**row, 'value': -7_000_000.0} if row['line_item'] == 'dividends_paid' else row
        for row in FFC_FACTS
    ]
    rows = compute_valuation(facts, price=None, assumptions=Assumptions())['rows']
    assert [row['method'] for row in rows] == ['earnings_power', 'composite']


@pytest.mark.parametrize(
    ('change', 'message'),
    [
        ({'eps': -5.0, 'profit_after_tax': -7_000_000.0}, 'no positive earnings'),
        ({'total_liabilities': 500_000_000.0}, 'no positive equity'),
    ],
)
def test_a_company_that_cannot_be_valued_says_why(change, message):
    facts = [{**row, 'value': change.get(row['line_item'], row['value'])} for row in FFC_FACTS]
    with pytest.raises(PermanentError, match=message):
        compute_valuation(facts, price=None, assumptions=Assumptions())


def test_unknown_liabilities_are_not_treated_as_no_equity():
    facts = [row for row in FFC_FACTS if row['line_item'] != 'total_liabilities']
    with pytest.raises(PermanentError, match='neither total equity'):
        compute_valuation(facts, price=None, assumptions=Assumptions())


def test_printed_equity_is_enough_without_total_liabilities():
    facts = [row for row in FFC_FACTS if row['line_item'] != 'total_liabilities']
    facts.append(fact('total_equity', 135_583_525.0))
    assert fair_values(facts) == pytest.approx(fair_values(FFC_FACTS))


def test_composite_records_every_case_and_input():
    rows = compute_valuation(FFC_FACTS, price=576.35, assumptions=Assumptions())['rows']
    composite = rows[-1]
    assert [row['method'] for row in rows] == ['earnings_power', 'ddm', 'composite']
    assert len(composite['inputs']['cases']) == 18
    assert composite['fair_low'] < composite['fair_base'] < composite['fair_high']
    assert composite['inputs']['shares'] == 1_423_108_600
    assert composite['inputs']['assumptions']['required_return'] == 0.17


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


def fair_values(facts: list[dict]) -> dict[str, float]:
    rows = compute_valuation(facts, price=576.35, assumptions=Assumptions())['rows']
    return {row['method']: row['fair_base'] for row in rows}


def test_fact_order_does_not_change_the_valuation():
    """EPS is stored in PKR; read first, it used to set the unit for everything."""
    eps_first = sorted(FFC_FACTS, key=lambda row: row['line_item'] != 'eps')
    assert fair_values(eps_first) == pytest.approx(fair_values(FFC_FACTS))


@pytest.mark.parametrize(('unit', 'per_thousand'), [('PKR', 1000.0), ('PKR_M', 0.001)])
def test_the_unit_a_filing_is_printed_in_does_not_change_the_valuation(unit, per_thousand):
    facts = [
        row if row['line_item'] == 'eps'
        else {**row, 'unit': unit, 'value': row['value'] * per_thousand}
        for row in FFC_FACTS
    ]
    assert fair_values(facts) == pytest.approx(fair_values(FFC_FACTS))


def test_a_loss_does_not_accept_a_wrong_face_value():
    base = resolve_shares(
        {'profit_after_tax': -1000.0, 'eps': -10.0, 'share_capital': 5000.0}, 10.0
    )
    assert base.source == 'profit_after_tax/eps'
    assert base.shares == 100.0
