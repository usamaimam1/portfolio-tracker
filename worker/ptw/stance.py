"""Buy / hold / sell stance per holding, derived by rule.

The decision is arithmetic on numbers that already passed the accounting checks:
a composite fair value against the current price. No model is consulted, so the
same inputs always produce the same stance and the reason can be read back.

`watch` is a first-class answer, not a fallback to fill the table: when a symbol
has no valuation, no price, or a failing filing, saying "not enough data" is the
honest output and the one a human should see first.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from .config import Settings
from .db import Db
from .documents import resolve_owner, utc_now
from .facts import latest_facts

log = logging.getLogger(__name__)

# Upside needed to lean either way. Asymmetric on purpose: a 10% discount is
# not the mirror image of a 10% premium when the inputs carry this much error.
BUY_UPSIDE = 0.10
SELL_UPSIDE = -0.10

MIN_PRICE = 1.0
# A fair value this far from the market price is far more likely to be a unit
# error in the filing than a genuine mispricing, so it is reported, not acted on.
IMPLAUSIBLE_LOW = 0.05
IMPLAUSIBLE_HIGH = 20.0

# Stored in `holding_ai_stances.model`, so a rule-derived stance can be told
# apart from one a language model wrote. The Netlify cross-check reads it.
RULE_MODEL = 'rules'


@dataclass
class Stance:
    symbol: str
    stance: str
    confidence: float
    rationale: str
    price: float | None
    fair_base: float | None
    fair_low: float | None = None
    fair_high: float | None = None
    band: str | None = None
    evidence: list[dict[str, Any]] = field(default_factory=list)


def _band(upside: float | None) -> str | None:
    if upside is None:
        return None
    if upside > 0.25:
        return 'deep discount'
    if upside > BUY_UPSIDE:
        return 'discount'
    if upside >= SELL_UPSIDE:
        return 'near fair value'
    if upside >= -0.30:
        return 'premium'
    return 'steep premium'


def derive_stance(
    symbol: str,
    *,
    price: float | None,
    valuations: list[dict[str, Any]],
    check_statuses: list[str] | None = None,
    has_thesis: bool = False,
) -> Stance:
    """Turn a valuation and a price into a stance, or into `watch` with a reason."""
    composite = next(
        (row for row in valuations if row.get('method') == 'composite'),
        valuations[0] if valuations else None,
    )

    if not composite or not composite.get('fair_base'):
        return Stance(
            symbol=symbol,
            stance='watch',
            confidence=5.0,
            rationale=(
                f'No fair value for {symbol} yet — run `ptw value {symbol}` '
                f'once its facts are extracted.'
            ),
            price=price,
            fair_base=None,
        )

    if price is None or price < MIN_PRICE:
        return Stance(
            symbol=symbol,
            stance='watch',
            confidence=5.0,
            rationale=(
                f'A fair value of {composite["fair_base"]:.2f} exists for {symbol} '
                f'but there is no usable price to compare it with.'
            ),
            price=price,
            fair_base=float(composite['fair_base']),
        )

    fair_base = float(composite['fair_base'])
    fair_low = float(composite.get('fair_low') or fair_base)
    fair_high = float(composite.get('fair_high') or fair_base)

    ratio = fair_base / price if price else 0
    if ratio < IMPLAUSIBLE_LOW or ratio > IMPLAUSIBLE_HIGH:
        return Stance(
            symbol=symbol,
            stance='watch',
            confidence=10.0,
            rationale=(
                f'The fair value for {symbol} ({fair_base:,.2f}) is {ratio:.3g}× the price '
                f'({price:,.2f}). That is almost certainly a unit error in the filing '
                f'(rupees against thousands), not a mispricing — check the statement header.'
            ),
            price=price,
            fair_base=fair_base,
            fair_low=fair_low,
            fair_high=fair_high,
            evidence=[{'kind': 'unit_suspicion', 'ratio': round(ratio, 6)}],
        )

    upside = fair_base / price - 1
    band = _band(upside)

    checks = check_statuses or []
    failed = [status for status in checks if status == 'fail']
    passed = [status for status in checks if status == 'pass']

    if failed:
        return Stance(
            symbol=symbol,
            stance='watch',
            confidence=10.0,
            rationale=(
                f'{len(failed)} accounting check(s) fail on the filing used to value '
                f'{symbol}, so the fair value of {fair_base:,.2f} cannot be trusted '
                f'yet. Fix the extraction before acting.'
            ),
            price=price,
            fair_base=fair_base,
            fair_low=fair_low,
            fair_high=fair_high,
            band=band,
            evidence=[{'kind': 'check_failed', 'count': len(failed)}],
        )

    # The composite is the average of the others, not a method of its own.
    methods = {row['method'] for row in valuations if row.get('method')} - {'composite'}
    if methods and 'earnings_power' not in methods:
        return Stance(
            symbol=symbol,
            stance='watch',
            confidence=10.0,
            rationale=(
                f'{symbol} has no positive earnings in the year being valued, so the fair '
                f'value of {fair_base:,.2f} rests on {" and ".join(sorted(methods))} alone. '
                f'That ignores the losses, so it is not a reason to buy or sell.'
            ),
            price=price,
            fair_base=fair_base,
            fair_low=fair_low,
            fair_high=fair_high,
            band=band,
            evidence=[{'kind': 'no_positive_earnings'}],
        )

    confidence = 50.0
    confidence += 20 if len(methods) >= 3 else 10 if len(methods) >= 2 else 0
    confidence += 15 if passed and not failed else 0
    confidence += 10 if has_thesis else 0
    # A degenerate range means every method agreed to the paisa, which in
    # practice means only one method produced a number.
    if fair_low == fair_high:
        confidence -= 20
    confidence = max(5.0, min(95.0, confidence))

    if upside > BUY_UPSIDE:
        stance = 'buy'
    elif upside < SELL_UPSIDE:
        stance = 'sell'
    else:
        stance = 'hold'

    direction = 'below' if upside > 0 else 'above'
    rationale = (
        f'Composite fair value {fair_base:,.2f} (range {fair_low:,.2f} – {fair_high:,.2f}) '
        f'against a price of {price:,.2f} leaves {upside * 100:+.1f}% — {band}. '
        f'The price sits {direction} the base case, and {len(methods)} valuation method(s) '
        f'with {len(passed)} passing check(s) support the estimate.'
    )

    return Stance(
        symbol=symbol,
        stance=stance,
        confidence=confidence,
        rationale=rationale,
        price=price,
        fair_base=fair_base,
        fair_low=fair_low,
        fair_high=fair_high,
        band=band,
        evidence=[
            {'kind': 'valuation', 'method': composite.get('method'), 'fair_base': fair_base},
            {'kind': 'price', 'value': price},
            {'kind': 'checks', 'passed': len(passed), 'failed': len(failed)},
        ],
    )


def latest_price(db: Db, symbol: str) -> float | None:
    rows = db.select('stock_prices', 'price', symbol=f'eq.{symbol}', limit=1)
    if not rows:
        return None
    try:
        return float(rows[0]['price'])
    except (TypeError, ValueError):
        return None


def compute_for_symbol(
    db: Db, user_id: str, symbol: str, *, as_of: str | None = None
) -> Stance:
    # Only the valuation and the checks for the period and filing in use today: a
    # newer-dated valuation may come from a report since found to be part-year.
    facts, period = latest_facts(db, user_id, symbol)
    valuations: list[dict[str, Any]] = []
    checks: list[dict[str, Any]] = []
    if facts:
        valuations = db.select(
            'valuations',
            'method, fair_low, fair_base, fair_high, as_of',
            user_id=f'eq.{user_id}',
            company_symbol=f'eq.{symbol}',
            as_of=f'eq.{as_of or period["period_end"]}',
        )
        checks = db.select(
            'document_checks',
            'status',
            user_id=f'eq.{user_id}',
            document_id=f'eq.{period["document_id"]}',
        )
    theses = db.select(
        'company_theses', 'id', user_id=f'eq.{user_id}', company_symbol=f'eq.{symbol}', limit=1
    )

    stance = derive_stance(
        symbol,
        price=latest_price(db, symbol),
        valuations=valuations,
        check_statuses=[row.get('status') or '' for row in checks],
        has_thesis=bool(theses),
    )

    db.insert(
        'holding_ai_stances',
        {
            'user_id': user_id,
            'symbol': symbol,
            'stance': stance.stance,
            'confidence': round(stance.confidence, 2),
            'validation': 'supported' if stance.stance != 'watch' else 'insufficient_filings',
            'rationale': stance.rationale,
            'filing_evidence': stance.evidence,
            # Upserting over a model-written row must not leave its details behind.
            'model': RULE_MODEL,
            'channel_claims': [],
            'youtube_doc_ids': [],
            'filing_doc_ids': [],
            'generated_at': utc_now(),
        },
        on_conflict='user_id,symbol',
        merge_duplicates=True,
    )
    return stance


def compute_all(db: Db, settings: Settings, user_id: str | None = None) -> list[Stance]:
    owner = user_id or resolve_owner(db, settings)
    symbols = {
        row['company_symbol']
        for row in db.select_all('facts', 'company_symbol', user_id=f'eq.{owner}')
    }
    # A symbol whose facts were all removed still has its old stance on screen, so
    # revisit those too. Stances a model wrote are not ours to replace here.
    symbols |= {
        row['symbol']
        for row in db.select_all('holding_ai_stances', 'symbol, model', user_id=f'eq.{owner}')
        if row.get('model') in (None, RULE_MODEL)
    }
    stances = []
    for symbol in sorted(symbols):
        try:
            stances.append(compute_for_symbol(db, owner, symbol))
        except Exception as exc:  # one symbol should not stop the sweep
            log.warning('stance failed for %s: %s', symbol, exc)
    return stances
