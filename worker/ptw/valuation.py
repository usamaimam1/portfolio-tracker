"""A range of fair values computed from validated facts.

Every scenario is arithmetic on numbers that already passed the accounting
checks; nothing here consults a model. Assumptions are explicit arguments, and
the ones used are written into `valuations.inputs` next to the ids of the facts
they came from, so a range can be rebuilt and argued with.
"""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass
from datetime import date
from typing import Any

import requests

from . import reference, stance
from .config import Settings
from .db import Db
from .documents import PermanentError, resolve_owner, utc_now
from .facts import in_rupees, latest_facts, valuation_basis

log = logging.getLogger(__name__)

FACE_VALUE_DEFAULT = 10.0
# Below this share of earnings, dividends say little about what a company is worth.
MIN_PAYOUT = 0.5
# EPS is printed to the paisa, so a small one is too rounded to give a share count.
MIN_EPS_FOR_SHARES = 0.5
EPS_ROUNDING = 0.0051


@dataclass
class Assumptions:
    """Investor inputs, not model outputs. Change these and the range changes.

    Nobody knows the right return or growth rate, so every combination of the low,
    middle and high of each is valued. The stance asks how many of them agree.
    """

    # The 10-year government bond yield (about 13% in December 2026) plus 4 points.
    required_return: float = 0.17
    return_spread: float = 0.02
    growth: float = 0.06
    growth_spread: float = 0.03
    face_value: float = FACE_VALUE_DEFAULT

    def cases(self) -> list[tuple[float, float]]:
        """(required return, growth) pairs. Return must exceed growth to be valued."""
        steps = (-1, 0, 1)
        return [
            (self.required_return + i * self.return_spread, self.growth + j * self.growth_spread)
            for i in steps
            for j in steps
            if self.required_return + i * self.return_spread
            > self.growth + j * self.growth_spread
        ]

    def as_dict(self) -> dict[str, float]:
        return asdict(self)


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    position = fraction * (len(ordered) - 1)
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


@dataclass
class ShareBase:
    shares: float
    source: str
    implied_eps: float | None = None


def resolve_shares(rupees: dict[str, float], face_value: float) -> ShareBase:
    """Pick a share count and say where it came from. Every input is in rupees.

    The statement's own EPS is validated by the accounting checks, so it is the
    authority: if share capital / face value reproduces it, use that; otherwise
    back the share count out of EPS so a wrong face value cannot distort every
    per-share figure.
    """
    profit = rupees.get('profit_after_tax')
    eps = rupees.get('eps')
    share_capital = rupees.get('share_capital')

    if share_capital and share_capital > 0:
        shares = share_capital / face_value
        if eps and profit:
            implied = profit / shares
            if abs(implied - eps) / abs(eps) <= 0.02:
                return ShareBase(
                    shares=shares, source='share_capital/face_value', implied_eps=implied
                )
        elif not eps:
            return ShareBase(shares=shares, source='share_capital/face_value')

    if eps and profit:
        return ShareBase(shares=profit / eps, source='profit_after_tax/eps')

    raise PermanentError('cannot derive a share count — facts lack share capital or EPS')


def equity(values: dict[str, float]) -> float | None:
    """Total equity, in the unit of `values`: as printed, or from the identity."""
    if values.get('total_equity') is not None:
        return values['total_equity']
    total = values.get('total_equity_and_liabilities')
    liabilities = values.get('total_liabilities')
    if total is None or liabilities is None:
        return None
    return total - liabilities


def last_twelve_months(
    facts: list[dict[str, Any]], interim: dict[str, Any], face_value: float
) -> list[dict[str, Any]]:
    """The facts for the 12 months to an interim report, in rupees.

    Full year + this year to date - the same months of last year. Earnings per share
    divide by today's share count, so a split or bonus issue does not distort them.
    """
    values = {row['line_item']: in_rupees(row) for row in facts}
    ids = {row['line_item']: row['id'] for row in facts}
    figures = interim['figures']
    if 'profit_after_tax' not in values:
        raise PermanentError('facts have no profit after tax — run extraction first')

    def rolled(item: str) -> float | None:
        if item not in values or 'prior' not in figures.get(item, {}):
            return None
        return values[item] + figures[item]['current'] - figures[item]['prior']

    current_eps = figures.get('eps', {}).get('current')
    if current_eps is not None and abs(current_eps) >= MIN_EPS_FOR_SHARES:
        # The year-end count only stands if it gives this EPS to the paisa: shares
        # issued since then change it.
        current_profit = figures['profit_after_tax']['current']
        shares = values.get('share_capital', 0.0) / face_value
        if not shares or abs(current_profit / shares - current_eps) > EPS_ROUNDING:
            shares = current_profit / current_eps
    else:
        shares = resolve_shares(values, face_value).shares

    profit = rolled('profit_after_tax')
    items = {
        'profit_after_tax': profit,
        'eps': profit / shares,
        'revenue': rolled('revenue'),
        # Without this year's payments the last 12 months' dividends are unknown.
        'dividends_paid': rolled('dividends_paid'),
        'total_equity': figures.get('total_equity', {}).get('current') or equity(values),
    }
    return [
        {'id': ids.get(item), 'line_item': item, 'value': value, 'unit': 'PKR'}
        for item, value in items.items()
        if value is not None
    ]


def compute_valuation(
    facts: list[dict[str, Any]],
    *,
    price: float | None,
    assumptions: Assumptions,
) -> dict[str, Any]:
    # Each fact carries its own unit: EPS is always rupees per share while the
    # statement around it may be in thousands or millions.
    values = {row['line_item']: in_rupees(row) for row in facts}
    facts_by_item = {row['line_item']: row for row in facts}

    profit = values.get('profit_after_tax')
    if profit is None:
        raise PermanentError('facts have no profit after tax — run extraction first')
    unit = facts_by_item['profit_after_tax']['unit']

    shares = resolve_shares(values, assumptions.face_value)
    eps = values.get('eps') or profit / shares.shares

    book = equity(values)
    book_per_share = (book / shares.shares) if book and shares.shares else None

    dividends = values.get('dividends_paid')
    dividend_per_share = (
        abs(dividends) / shares.shares
        if dividends is not None and shares.shares
        else None
    )

    if eps <= 0:
        raise PermanentError('no positive earnings in the 12 months being valued')

    # Growth has to be paid for out of profit: a company earning 20% on its equity
    # must keep a quarter of its earnings to grow 5%. Without a balance sheet that
    # cost is unknown, and leaving it out would flatter every company.
    if book is None:
        raise PermanentError(
            'neither total equity nor total liabilities was found in the balance sheet'
        )
    if book <= 0:
        raise PermanentError('no positive equity on the balance sheet')
    return_on_equity = profit / book

    def value(cash_per_share: float, required: float, growth: float) -> float:
        """Worth of paying out up to `cash_per_share` a year, growing at `growth`."""
        if growth >= return_on_equity:
            growth = 0.0  # it cannot fund this growth, so assume none
        affordable = eps * (1 - growth / return_on_equity)
        return min(cash_per_share, affordable) * (1 + growth) / (required - growth)

    cases = assumptions.cases()
    values_by_method = {
        'earnings_power': (
            [value(eps, *case) for case in cases],
            'earnings per share, less what must be kept to fund growth',
        )
    }
    if dividend_per_share and dividend_per_share >= MIN_PAYOUT * eps:
        values_by_method['ddm'] = (
            [value(dividend_per_share, *case) for case in cases],
            'dividend per share, no higher than growth leaves affordable',
        )

    inputs = {
        'assumptions': assumptions.as_dict(),
        'unit': unit,
        'shares': shares.shares,
        'shares_source': shares.source,
        'eps': eps,
        'return_on_equity': return_on_equity,
        'dividend_per_share': dividend_per_share,
        'facts': {
            name: facts_by_item[name]['id']
            for name in ('profit_after_tax', 'eps', 'dividends_paid', 'share_capital',
                         'total_equity', 'total_equity_and_liabilities', 'total_liabilities')
            if name in facts_by_item
        },
    }

    def summarise(method: str, fair_values: list[float], notes: str) -> dict[str, Any]:
        return {
            'method': method,
            'fair_low': percentile(fair_values, 0.1),
            'fair_base': percentile(fair_values, 0.5),
            'fair_high': percentile(fair_values, 0.9),
            'notes': notes,
            'inputs': {**inputs, 'cases': [round(value, 2) for value in fair_values]},
        }

    rows = [
        summarise(method, fair_values, note)
        for method, (fair_values, note) in values_by_method.items()
    ]
    every_case = [
        value for fair_values, _note in values_by_method.values() for value in fair_values
    ]
    rows.append(
        summarise(
            'composite',
            every_case,
            f'middle of {len(every_case)} cases; the range leaves out the top and bottom tenth',
        )
    )

    composite = rows[-1]
    return {
        'rows': rows,
        'price': price,
        'unit': unit,
        'shares': shares.shares,
        'shares_source': shares.source,
        'eps': eps,
        'book_per_share': book_per_share,
        'dividend_per_share': dividend_per_share,
        'upside_pct': (
            (composite['fair_base'] / price - 1) * 100 if price and price > 0 else None
        ),
    }


def latest_price(db: Db, symbol: str) -> float | None:
    rows = db.select('stock_prices', 'price', symbol=f'eq.{symbol}')
    if not rows:
        return None
    try:
        return float(rows[0]['price'])
    except (TypeError, ValueError):
        return None


def handle_value(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    symbol = str(payload.get('symbol') or '').strip().upper()
    if not symbol:
        raise PermanentError('value_company job has no symbol')

    owner = resolve_owner(db, settings, payload)
    facts, period = valuation_basis(db, owner, symbol)
    if not facts:
        raise PermanentError(f'no facts for {symbol} — extract a filing first')

    as_of = payload.get('asOf') or str(period['period_end'])
    assumptions = Assumptions(
        required_return=float(payload.get('requiredReturn') or settings.valuation_required_return),
        growth=float(payload.get('growth') or settings.valuation_growth),
    )

    existing = {
        'user_id': f'eq.{owner}',
        'company_symbol': f'eq.{symbol}',
        'as_of': f'eq.{as_of}',
    }
    if not payload.get('asOf'):
        # The app shows the newest valuation. One dated later than today's basis comes
        # from a report that has since been withdrawn.
        db.delete('valuations', {**existing, 'as_of': f'gt.{as_of}'})
    try:
        interim = period['interim']
        if interim:
            facts = last_twelve_months(facts, interim, assumptions.face_value)
        result = compute_valuation(facts, price=latest_price(db, symbol), assumptions=assumptions)
    except PermanentError as exc:
        # The facts no longer support a valuation (a reviewer rejected the profit,
        # say), so the earlier one and the stance built on it must not linger.
        db.delete('valuations', existing)
        stance.compute_for_symbol(db, owner, symbol, as_of=as_of, reason=str(exc))
        raise

    basis = f"{'last 12 months' if interim else 'full year'} to {period['period_end']}"
    db.delete('valuations', existing)
    db.insert(
        'valuations',
        [
            {
                'user_id': owner,
                'company_symbol': symbol,
                'as_of': as_of,
                'method': row['method'],
                'fair_low': round(row['fair_low'], 2),
                'fair_base': round(row['fair_base'], 2),
                'fair_high': round(row['fair_high'], 2),
                'currency': 'PKR',
                'inputs': {**row['inputs'], 'basis': {**period, 'label': basis}},
                'notes': f"{basis}: {row['notes']}",
            }
            for row in result['rows']
        ],
    )

    log.info(
        'valued %s at %s: base %.2f (low %.2f, high %.2f), price %s',
        symbol,
        as_of,
        result['rows'][-1]['fair_base'],
        result['rows'][-1]['fair_low'],
        result['rows'][-1]['fair_high'],
        result['price'],
    )
    reference.refresh(db, requests.Session(), symbol)
    # A fresh valuation invalidates the stance derived from the previous one.
    try:
        derived = stance.compute_for_symbol(db, owner, symbol, as_of=as_of)
        stance_note = {'stance': derived.stance, 'confidence': derived.confidence}
    except Exception as exc:  # a stance failure must not lose the valuation
        log.warning('stance for %s failed: %s', symbol, exc)
        stance_note = None

    return {
        'stance': stance_note,
        'symbol': symbol,
        'asOf': as_of,
        'basis': basis,
        'price': result['price'],
        'fairLow': round(result['rows'][-1]['fair_low'], 2),
        'fairBase': round(result['rows'][-1]['fair_base'], 2),
        'fairHigh': round(result['rows'][-1]['fair_high'], 2),
        'upsidePct': round(result['upside_pct'], 1) if result['upside_pct'] is not None else None,
        'methods': [row['method'] for row in result['rows']],
        'shares': result['shares'],
        'sharesSource': result['shares_source'],
        'eps': result['eps'],
    }


def as_of_today() -> str:
    return date.today().isoformat()


__all__ = [
    'Assumptions',
    'ShareBase',
    'compute_valuation',
    'equity',
    'handle_value',
    'last_twelve_months',
    'latest_facts',
    'latest_price',
    'resolve_shares',
    'utc_now',
]
