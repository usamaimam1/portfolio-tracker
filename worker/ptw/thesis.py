"""The written thesis: prose over numbers that were computed elsewhere.

The model is given a JSON block of facts, checks, valuation scenarios, and claims
and is told to write a note using only those numbers. Afterwards every numeric
token in its output is matched against the input; anything it made up is listed
in `validation.unknown` and the thesis is stored as `needs_review`.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from .config import Settings
from .db import Db
from .documents import PermanentError, resolve_owner, utc_now
from .facts import valuation_basis
from .llm import LLM, LLMError

log = logging.getLogger(__name__)

MAX_CLAIMS_IN_PROMPT = 8
NUMBER_RE = re.compile(r'\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?')

THESIS_SYSTEM_PROMPT = """You are an equity analyst writing a short research
note for a personal portfolio.

Rules:
- Use ONLY the numbers in the JSON input. Never compute a new ratio, growth rate, or
  price target, and never invent a number that is not in the input.
- Quote numbers as they appear in the input (for example 432,410,443 or 16.0).
- Video claims are opinions, not facts: attribute them ("a market commentator argued ...").
- Do not perform arithmetic, and do not imply it: never present one number as
  derived from another unless the input states the relationship.
- Be direct and skeptical. State what would change your mind.
- 250-450 words total.

Return only JSON:
{"summary": "one paragraph",
 "sections": [{"title": "Financials", "body": "..."}],
 "risks": ["..."],
 "catalysts": ["..."],
 "cited_line_items": ["revenue", "profit_after_tax"]}"""


def build_thesis_input(
    *,
    symbol: str,
    company_name: str | None = None,
    as_of: str,
    facts: list[dict[str, Any]],
    checks: list[dict[str, Any]],
    valuations: list[dict[str, Any]],
    claims: list[dict[str, Any]],
    price: float | None,
) -> dict[str, Any]:
    return {
        'company_symbol': symbol,
        'company_name': company_name,
        'as_of': as_of,
        'price': price,
        'facts': [
            {
                'line_item': row['line_item'],
                'value': float(row['value']),
                'unit': row['unit'],
                'period_end': row['period_end'],
            }
            for row in facts
        ],
        'checks': [
            {
                'check_name': row['check_name'],
                'status': row['status'],
                'actual': float(row['actual']) if row.get('actual') is not None else None,
            }
            for row in checks
        ],
        'valuations': [
            {
                'method': row['method'],
                'fair_low': float(row['fair_low']),
                'fair_base': float(row['fair_base']),
                'fair_high': float(row['fair_high']),
            }
            for row in valuations
            if row.get('fair_base') is not None
        ],
        'claims': [
            {
                'company_symbol': row.get('company_symbol'),
                'claim': row.get('claim'),
                'stance': row.get('stance'),
                'start_seconds': row.get('start_seconds'),
            }
            for row in claims
        ],
    }


def _variants(value: float) -> set[str]:
    """Formatted spellings of a number, both signed and absolute.

    Costs and outflows are stored negative (cost_of_sales is -301,799,729) but
    prose normally quotes them as a magnitude, so both forms are allowed.
    """
    variants = set()
    for number in (value, abs(value)):
        for spec in ('{:.0f}', '{:.1f}', '{:.2f}', '{:,.0f}', '{:,.1f}', '{:,.2f}'):
            try:
                variants.add(spec.format(number))
            except (ValueError, TypeError):
                continue
    return variants


def allowed_numbers(payload: dict[str, Any]) -> set[str]:
    allowed: set[str] = set()
    for fact in payload.get('facts', []):
        allowed |= _variants(float(fact['value']))
    for valuation in payload.get('valuations', []):
        for key in ('fair_low', 'fair_base', 'fair_high'):
            if valuation.get(key) is not None:
                allowed |= _variants(float(valuation[key]))
    for check in payload.get('checks', []):
        if check.get('actual') is not None:
            allowed |= _variants(float(check['actual']))
    if payload.get('price') is not None:
        allowed |= _variants(float(payload['price']))
    for claim in payload.get('claims', []):
        if claim.get('start_seconds') is not None:
            allowed.add(str(int(claim['start_seconds'])))
    allowed.add(str(payload.get('as_of', ''))[:4])
    return allowed


def find_unknown_numbers(text: str, allowed: set[str]) -> list[str]:
    """Numbers in the prose that were not in the model's input.

    Small integers (a count of risks, a percentage of the year) and calendar
    years are ignored; anything else is a fabricated figure.
    """
    unknown: list[str] = []
    for token in NUMBER_RE.findall(text or ''):
        if token in allowed:
            continue
        stripped = token.replace(',', '')
        if stripped.isdigit() and len(stripped) <= 3 and int(stripped) <= 100:
            continue
        if stripped.isdigit() and len(stripped) == 4 and 1990 <= int(stripped) <= 2100:
            continue
        if token not in unknown:
            unknown.append(token)
    return unknown


def render_markdown(payload: dict[str, Any]) -> str:
    parts: list[str] = []
    summary = str(payload.get('summary') or '').strip()
    if summary:
        parts.append(summary)

    for section in payload.get('sections') or []:
        if not isinstance(section, dict):
            continue
        title = str(section.get('title') or '').strip()
        body = str(section.get('body') or '').strip()
        if not body:
            continue
        parts.append(f'## {title}\n\n{body}' if title else body)

    risks = [str(item).strip() for item in payload.get('risks') or [] if str(item).strip()]
    if risks:
        parts.append('## Risks\n\n' + '\n'.join(f'- {item}' for item in risks))

    catalysts = [str(item).strip() for item in payload.get('catalysts') or [] if str(item).strip()]
    if catalysts:
        parts.append('## Catalysts\n\n' + '\n'.join(f'- {item}' for item in catalysts))

    return '\n\n'.join(parts).strip()


def handle_thesis(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    symbol = str(payload.get('symbol') or '').strip().upper()
    if not symbol:
        raise PermanentError('write_thesis job has no symbol')

    owner = resolve_owner(db, settings, payload)
    # The facts are the last full year's; the valuation may cover a later 12 months.
    facts, period = valuation_basis(db, owner, symbol)
    if not facts:
        raise PermanentError(f'no facts for {symbol} — extract a filing first')

    as_of = str(payload.get('asOf') or period['period_end'])

    valuations = [
        row
        for row in db.select(
            'valuations',
            'method, fair_low, fair_base, fair_high',
            user_id=f'eq.{owner}',
            company_symbol=f'eq.{symbol}',
            as_of=f'eq.{as_of}',
        )
    ]
    if not valuations:
        raise PermanentError(f'no valuation for {symbol} on {as_of} — run ptw value first')

    checks = db.select(
        'document_checks',
        'check_name, status, actual',
        user_id=f'eq.{owner}',
        document_id=f"eq.{facts[0]['source_document_id']}",
        order='check_name.asc',
    )

    claims = db.select(
        'claims',
        'claim, stance, company_symbol, start_seconds, verification',
        user_id=f'eq.{owner}',
        company_symbol=f'eq.{symbol}',
        order='confidence.desc.nullslast',
        limit=MAX_CLAIMS_IN_PROMPT,
    )

    price_rows = db.select('stock_prices', 'price', symbol=f'eq.{symbol}')
    price = float(price_rows[0]['price']) if price_rows else None

    profile = db.select('companies', 'name', symbol=f'eq.{symbol}')
    thesis_input = build_thesis_input(
        symbol=symbol,
        company_name=(profile[0].get('name') if profile else None),
        as_of=as_of,
        facts=facts,
        checks=checks,
        valuations=valuations,
        claims=claims,
        price=price,
    )

    llm = LLM(settings, db)
    result = llm.chat_json(
        THESIS_SYSTEM_PROMPT,
        'Data:\n'
        + json.dumps(thesis_input, ensure_ascii=False, indent=1)
        + '\n\nWrite the note as JSON.',
        kind='thesis',
        user_id=owner,
        max_tokens=1600,
    )

    markdown = render_markdown(result.payload)
    if not markdown:
        raise LLMError('model returned an empty thesis', retryable=False)

    unknown = find_unknown_numbers(markdown, allowed_numbers(thesis_input))
    status = 'auto' if not unknown else 'needs_review'

    cited_items = [
        str(item)
        for item in result.payload.get('cited_line_items') or []
        if isinstance(item, str)
    ]
    cited_ids = [
        row['id'] for row in facts if row['line_item'] in cited_items
    ]

    previous = db.select(
        'company_theses',
        'markdown, status',
        user_id=f'eq.{owner}',
        company_symbol=f'eq.{symbol}',
        as_of=f'eq.{as_of}',
    )
    was_verified = bool(previous) and previous[0].get('status') == 'verified'
    if was_verified and previous[0].get('markdown') != markdown:
        # Keep the new note but hand it back for review: a verified thesis must
        # not change underneath the reader.
        status = 'needs_review'

    db.delete(
        'company_theses',
        {'user_id': f'eq.{owner}', 'company_symbol': f'eq.{symbol}', 'as_of': f'eq.{as_of}'},
    )
    db.insert(
        'company_theses',
        {
            'user_id': owner,
            'company_symbol': symbol,
            'as_of': as_of,
            'markdown': markdown,
            'summary': str(result.payload.get('summary') or '')[:1000],
            'model': result.model,
            'cited_fact_ids': cited_ids,
            'inputs': thesis_input,
            'validation': {
                'unknown_numbers': unknown,
                'allowed_count': len(allowed_numbers(thesis_input)),
                'cost_usd': result.cost_usd,
                'replaced_verified': was_verified and previous[0].get('markdown') != markdown,
            },
            'status': status,
            'updated_at': utc_now(),
        },
    )

    log.info(
        'thesis %s %s: %d chars, %d unknown number(s), status %s',
        symbol,
        as_of,
        len(markdown),
        len(unknown),
        status,
    )
    return {
        'symbol': symbol,
        'asOf': as_of,
        'chars': len(markdown),
        'unknownNumbers': unknown,
        'status': status,
        'citedFacts': len(cited_ids),
        'costUsd': result.cost_usd,
    }
