"""Fair-value scenarios computed from validated facts.

Every scenario is arithmetic on numbers that already passed the accounting
checks; nothing here consults a model. Assumptions are explicit arguments, and
the ones used are written into `valuations.inputs` next to the ids of the facts
they came from, so a range can be rebuilt and argued with.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date
from typing import Any

from . import stance
from .config import Settings
from .db import Db
from .documents import PermanentError, resolve_owner, utc_now

log = logging.getLogger(__name__)

FACE_VALUE_DEFAULT = 10.0


@dataclass
class Assumptions:
    """Investor inputs, not model outputs. Change these and the range changes."""

    required_return: float = 0.16
    dividend_growth: float = 0.05
    target_price_to_book: float = 1.2
    # Scenario spread around the base case.
    return_spread: float = 0.02
    growth_spread: float = 0.01
    book_spread: float = 0.15
    face_value: float = FACE_VALUE_DEFAULT

    def scenarios(self) -> dict[str, dict[str, float]]:
        return {
            'low': {
                'required_return': self.required_return + self.return_spread,
                'dividend_growth': max(self.dividend_growth - self.growth_spread, 0.0),
                'target_price_to_book': self.target_price_to_book * (1 - self.book_spread),
            },
            'base': {
                'required_return': self.required_return,
                'dividend_growth': self.dividend_growth,
                'target_price_to_book': self.target_price_to_book,
            },
            'high': {
                'required_return': max(self.required_return - self.return_spread, 0.01),
                'dividend_growth': self.dividend_growth + self.growth_spread,
                'target_price_to_book': self.target_price_to_book * (1 + self.book_spread),
            },
        }

    def as_dict(self) -> dict[str, float]:
        return {
            'required_return': self.required_return,
            'dividend_growth': self.dividend_growth,
            'target_price_to_book': self.target_price_to_book,
            'return_spread': self.return_spread,
            'growth_spread': self.growth_spread,
            'book_spread': self.book_spread,
            'face_value': self.face_value,
        }


@dataclass
class ShareBase:
    shares: float
    source: str
    implied_eps: float | None = None


def latest_facts(db: Db, user_id: str, symbol: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rows = db.select(
        'facts',
        'id, line_item, value, unit, period_end, period_kind, statement, source_document_id',
        user_id=f'eq.{user_id}',
        company_symbol=f'eq.{symbol}',
        order='period_end.desc',
    )
    if not rows:
        return [], {}

    # A single quarter is not a valuation base: an EPS of one quarter would look
    # like a cheap stock. Use the latest full year, even when a newer quarter exists.
    annual = [row for row in rows if row['period_kind'] == 'A']
    if not annual:
        return [], {}

    latest_period = max(row['period_end'] for row in annual)
    selected = [row for row in annual if row['period_end'] == latest_period]
    return selected, {'period_end': latest_period, 'period_kind': 'A'}


def resolve_shares(
    values: dict[str, float], facts_by_item: dict[str, dict[str, Any]], face_value: float
) -> ShareBase:
    """Pick a share count and say where it came from.

    The statement's own EPS is validated by the accounting checks, so it is the
    authority: if share capital / face value reproduces it, use that; otherwise
    back the share count out of EPS so a wrong face value cannot distort every
    per-share figure.
    """
    profit = values.get('profit_after_tax')
    eps = values.get('eps')
    share_capital = values.get('share_capital')

    if share_capital and share_capital > 0:
        shares = share_capital * 1000 / face_value  # facts are in PKR '000
        if eps and profit:
            implied = (profit * 1000) / shares
            if abs(implied - eps) / eps <= 0.02:
                return ShareBase(
                    shares=shares, source='share_capital/face_value', implied_eps=implied
                )
        elif not eps:
            return ShareBase(shares=shares, source='share_capital/face_value')

    if eps and profit:
        return ShareBase(shares=(profit * 1000) / eps, source='profit_after_tax/eps')

    raise PermanentError('cannot derive a share count — facts lack share capital or EPS')


def equity(values: dict[str, float]) -> float | None:
    """Total equity in the statement's own unit, from the balance sheet identity."""
    total = values.get('total_equity_and_liabilities')
    liabilities = values.get('total_liabilities')
    if total is None or liabilities is None:
        return None
    return total - liabilities


def compute_valuation(
    facts: list[dict[str, Any]],
    *,
    price: float | None,
    assumptions: Assumptions,
) -> dict[str, Any]:
    values = {row['line_item']: float(row['value']) for row in facts}
    facts_by_item = {row['line_item']: row for row in facts}

    unit = facts[0]['unit'] if facts else 'PKR_000'
    scale = {'PKR': 1.0, 'PKR_000': 1000.0, 'PKR_M': 1_000_000.0}.get(unit, 1000.0)

    profit = values.get('profit_after_tax')
    if profit is None:
        raise PermanentError('facts have no profit after tax — run extraction first')

    shares = resolve_shares(values, facts_by_item, assumptions.face_value)
    eps = values.get('eps') or (profit * scale) / shares.shares

    book = equity(values)
    book_per_share = (book * scale / shares.shares) if book and shares.shares else None

    dividends = values.get('dividends_paid')
    dividend_per_share = (
        abs(dividends) * scale / shares.shares
        if dividends is not None and shares.shares
        else None
    )

    rows: list[dict[str, Any]] = []
    scenarios = assumptions.scenarios()

    def add(method: str, numerator: str, compute, note: str) -> None:
        results: dict[str, float] = {}
        for label, scenario in scenarios.items():
            value = compute(scenario)
            if value is None:
                return
            results[label] = value
        rows.append(
            {
                'method': method,
                'fair_low': results['low'],
                'fair_base': results['base'],
                'fair_high': results['high'],
                'notes': note,
                'inputs': {
                    'numerator': numerator,
                    'unit': unit,
                    'shares': shares.shares,
                    'shares_source': shares.source,
                    'scenarios': scenarios,
                    'facts': {
                        name: facts_by_item[name]['id']
                        for name in ('profit_after_tax', 'eps', 'dividends_paid', 'share_capital',
                                     'total_equity_and_liabilities', 'total_liabilities')
                        if name in facts_by_item
                    },
                },
            }
        )

    add(
        'earnings_power',
        'eps',
        lambda scenario: eps / scenario['required_return'] if eps > 0 else None,
        'earnings per share divided by the required return (no growth)',
    )

    if dividend_per_share and dividend_per_share > 0:
        add(
            'ddm',
            'dps',
            lambda scenario: (
                dividend_per_share * (1 + scenario['dividend_growth'])
                / (scenario['required_return'] - scenario['dividend_growth'])
                if scenario['required_return'] > scenario['dividend_growth']
                else None
            ),
            'Gordon growth: next dividend divided by (required return - growth)',
        )

    if book_per_share and book_per_share > 0:
        add(
            'book_value',
            'bvps',
            lambda scenario: book_per_share * scenario['target_price_to_book'],
            'book value per share at the target price-to-book',
        )

    if not rows:
        raise PermanentError('no valuation method could be applied to these facts')

    # The composite range is the spread of the methods' base cases, not the union
    # of every scenario: mixing one method's downside with another's upside would
    # square the uncertainty and produce a range nobody can act on.
    composite_inputs = {row['method']: row['fair_base'] for row in rows}
    rows.append(
        {
            'method': 'composite',
            'fair_low': min(row['fair_base'] for row in rows),
            'fair_base': sum(row['fair_base'] for row in rows) / len(rows),
            'fair_high': max(row['fair_base'] for row in rows),
            'notes': f'min/mean/max of {len(rows)} method base cases',
            'inputs': {
                'assumptions': assumptions.as_dict(),
                'methods': composite_inputs,
                'shares': shares.shares,
                'shares_source': shares.source,
                'unit': unit,
            },
        }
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
    facts, period = latest_facts(db, owner, symbol)
    if not facts:
        raise PermanentError(f'no facts for {symbol} — extract a filing first')

    as_of = payload.get('asOf') or str(period['period_end'])
    assumptions = Assumptions(
        required_return=float(payload.get('requiredReturn') or settings.valuation_required_return),
        dividend_growth=float(payload.get('dividendGrowth') or settings.valuation_dividend_growth),
        target_price_to_book=float(payload.get('targetPb') or settings.valuation_target_pb),
    )

    result = compute_valuation(facts, price=latest_price(db, symbol), assumptions=assumptions)

    db.delete(
        'valuations',
        {'user_id': f'eq.{owner}', 'company_symbol': f'eq.{symbol}', 'as_of': f'eq.{as_of}'},
    )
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
                'inputs': row['inputs'],
                'notes': row['notes'],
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
    # A fresh valuation invalidates the stance derived from the previous one.
    try:
        derived = stance.compute_for_symbol(db, owner, symbol)
        stance_note = {'stance': derived.stance, 'confidence': derived.confidence}
    except Exception as exc:  # a stance failure must not lose the valuation
        log.warning('stance for %s failed: %s', symbol, exc)
        stance_note = None

    return {
        'stance': stance_note,
        'symbol': symbol,
        'asOf': as_of,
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
    'latest_facts',
    'latest_price',
    'resolve_shares',
    'utc_now',
]
