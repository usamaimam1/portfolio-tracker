"""The stance rule: arithmetic in, decision out, with the caveats first-class."""

from __future__ import annotations

from ptw.stance import derive_stance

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
