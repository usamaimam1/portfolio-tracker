"""Buy / hold / sell stance per holding, derived by rule.

Fair value depends on a return and a growth rate nobody knows, so one number is
not enough to act on. The valuation covers a range of both, and a stance needs at
least 80% of those cases to agree. No model is consulted, so the same inputs always
produce the same stance and the reason can be read back.

`watch` is a first-class answer, not a fallback to fill the table: when the data
is missing, old or contradicted, or the answer turns on the assumptions, saying so
is the honest output and the one a human should see first.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from . import reference
from .config import Settings
from .db import Db
from .documents import resolve_owner, utc_now
from .facts import profit_covered, valuation_basis

log = logging.getLogger(__name__)

# Gap from the price needed for a case to count as cheap or dear.
BUY_UPSIDE = 0.10
SELL_UPSIDE = -0.10
# Share of the valued cases that must agree before saying buy or sell.
AGREEMENT = 0.8
MAX_PRICE_AGE = timedelta(days=7)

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
    # Percentage of valued cases that agree with the stance; None for `watch`.
    confidence: float | None
    rationale: str
    price: float | None = None
    fair_base: float | None = None
    evidence: list[dict[str, Any]] = field(default_factory=list)


def derive_stance(
    symbol: str,
    *,
    price: float | None,
    valuations: list[dict[str, Any]],
    check_statuses: list[str] | None = None,
    problems: list[str] | None = None,
    reason: str | None = None,
) -> Stance:
    """Turn a valuation and a price into a stance, or into `watch` with a reason.

    `problems` are reasons the inputs cannot be relied on; any of them means `watch`.
    `reason` says why there is no valuation, when that is known.
    """
    composite = next((row for row in valuations if row.get('method') == 'composite'), None)
    fair_base = float(composite['fair_base']) if composite else None

    def watch(rationale: str, kind: str) -> Stance:
        return Stance(symbol, 'watch', None, rationale, price, fair_base, [{'kind': kind}])

    if composite is None or not fair_base:
        why = reason or (
            f'`ptw value {symbol}` needs profit, EPS and a balance sheet from one annual report'
        )
        return watch(f'No fair value for {symbol} yet: {why}.', 'no_valuation')

    if price is None or price < MIN_PRICE:
        return watch(f'There is no usable price for {symbol} to compare with.', 'no_price')

    ratio = fair_base / price
    if ratio < IMPLAUSIBLE_LOW or ratio > IMPLAUSIBLE_HIGH:
        return watch(
            f'The fair value for {symbol} ({fair_base:,.2f}) is {ratio:.3g}× the price '
            f'({price:,.2f}). That is almost certainly a unit error in the filing '
            f'(rupees against thousands), not a mispricing — check the statement header.',
            'unit_suspicion',
        )

    failed = [status for status in check_statuses or [] if status == 'fail']
    if failed:
        return watch(
            f'{len(failed)} accounting check(s) fail on the reports used to value {symbol}, '
            f'so its fair value cannot be trusted yet. Fix the extraction before acting.',
            'check_failed',
        )

    if problems:
        return watch(f'Not safe to act on {symbol}: {"; ".join(problems)}.', 'unconfirmed')

    cases = [float(value) for value in (composite.get('inputs') or {}).get('cases') or []]
    if not cases:
        return watch(
            f'The valuation of {symbol} predates the range test — run `ptw value {symbol}`.',
            'no_cases',
        )

    cheap = sum(value / price - 1 > BUY_UPSIDE for value in cases) / len(cases)
    dear = sum(value / price - 1 < SELL_UPSIDE for value in cases) / len(cases)
    upside = fair_base / price - 1
    summary = (
        f'Across {len(cases)} combinations of return and growth, the shares look cheap at '
        f'{price:,.2f} in {cheap:.0%} and dear in {dear:.0%}. The middle fair value is '
        f'{fair_base:,.2f} ({upside:+.0%}).'
    )

    if cheap >= AGREEMENT:
        verdict, agreement = 'buy', cheap
    elif dear >= AGREEMENT:
        verdict, agreement = 'sell', dear
    elif SELL_UPSIDE <= upside <= BUY_UPSIDE:
        # Nothing strong either way, and the price sits near the middle of the range.
        verdict, agreement = 'hold', 1 - cheap - dear
    else:
        return watch(
            f'{summary} The answer depends on the assumptions, so it is not a reason '
            f'to buy or sell.',
            'assumption_dependent',
        )

    return Stance(
        symbol,
        verdict,
        round(agreement * 100, 1),
        summary,
        price,
        fair_base,
        [
            {'kind': 'cases', 'count': len(cases), 'cheap': cheap, 'dear': dear},
            {'kind': 'price', 'value': price},
        ],
    )


def latest_price(db: Db, symbol: str, now: datetime) -> tuple[float | None, list[str]]:
    """The stored price, and a problem to report when it is too old to use."""
    rows = db.select('stock_prices', 'price, updated_at', symbol=f'eq.{symbol}', limit=1)
    if not rows:
        return None, []
    updated = datetime.fromisoformat(str(rows[0]['updated_at']))
    stale = now - updated > MAX_PRICE_AGE
    return float(rows[0]['price']), [f'its price is from {updated.date()}'] if stale else []


def compute_for_symbol(
    db: Db,
    user_id: str,
    symbol: str,
    *,
    as_of: str | None = None,
    reason: str | None = None,
) -> Stance:
    now = datetime.now(timezone.utc)
    price, problems = latest_price(db, symbol, now)
    # Only the valuation and the checks for the period and filings in use today: a
    # newer-dated valuation may come from a report since found to be part-year.
    facts, period = valuation_basis(db, user_id, symbol)
    valuations: list[dict[str, Any]] = []
    checks: list[dict[str, Any]] = []
    if facts:
        valuations = db.select(
            'valuations',
            'method, fair_low, fair_base, fair_high, as_of, inputs',
            user_id=f'eq.{user_id}',
            company_symbol=f'eq.{symbol}',
            as_of=f'eq.{as_of or period["period_end"]}',
        )
        for document_id in period['documents']:
            checks += db.select(
                'document_checks',
                'status',
                user_id=f'eq.{user_id}',
                document_id=f'eq.{document_id}',
            )
        published = db.select('company_reference', '*', symbol=f'eq.{symbol}', limit=1)
        profit = profit_covered(facts, period)
        if not valuations and profit is not None and profit <= 0:
            span = 'last 12 months were' if period['interim'] else 'latest full year was'
            reason = f'its {span} a loss'
        composite = next((row for row in valuations if row['method'] == 'composite'), {})
        problems += reference.problems(
            published[0] if published else None,
            facts=facts,
            year=int(str(period['annual_end'])[:4]),
            shares=(composite.get('inputs') or {}).get('shares'),
            now=now,
            interim=period['interim'],
        )

    stance = derive_stance(
        symbol,
        price=price,
        valuations=valuations,
        check_statuses=[row.get('status') or '' for row in checks],
        problems=problems,
        reason=reason,
    )

    db.insert(
        'holding_ai_stances',
        {
            'user_id': user_id,
            'symbol': symbol,
            'stance': stance.stance,
            'confidence': stance.confidence,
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


def compute_all(
    db: Db,
    settings: Settings,
    user_id: str | None = None,
    *,
    prepare: Callable[[str], None] | None = None,
) -> list[Stance]:
    """Every symbol's stance. `prepare` runs first, to refresh what a stance reads."""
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
            if prepare:
                prepare(symbol)
            stances.append(compute_for_symbol(db, owner, symbol))
        except Exception as exc:  # one symbol should not stop the sweep
            log.warning('stance failed for %s: %s', symbol, exc)
    return stances
