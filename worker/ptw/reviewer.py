"""Deterministic review checks for the review queue.

Every rule here is arithmetic or string comparison against the source the item
claims to come from — a fact against its cited page, a claim against its
transcript, a dividend against itself. No model is involved, so a verdict can be
explained and re-run for free.

The output never accepts anything. A finding only moves an item up the queue and
says why, which is what a reviewer needs before spending attention on it.
"""

from __future__ import annotations

import logging
import re
from collections import defaultdict
from datetime import date
from typing import Any

from .config import Settings
from .db import Db, chunks
from .documents import PermanentError, resolve_owner, utc_now
from .extract import EQUITY_COMPONENTS, SIMPLE_CHECKS

log = logging.getLogger(__name__)

ITEM_TYPES = ('fact', 'claim', 'thesis', 'dividend')
LEVEL_ORDER = {'ok': 0, 'info': 1, 'suspect': 2}
CONFLICT_TOLERANCE = 0.005
DUPLICATE_SIMILARITY = 0.8

UNIT_MARKERS = (
    ('PKR_000', re.compile(r"(?:rs\.?|rupees)\s*[‘’'`]?\s*000", re.I)),
    ('PKR_000', re.compile(r'\b(?:rupees|amounts?)\s+in\s+thousands?\b', re.I)),
    ('PKR_M', re.compile(r'\b(?:rs\.?|rupees)\s*(?:m|mn|million)\b', re.I)),
    ('PKR_M', re.compile(r'\b(?:rupees|amounts?)\s+in\s+millions?\b', re.I)),
)

NAME_STOPWORDS = {'limited', 'company', 'corporation', 'industries', 'pakistan', 'the'}

# Devanagari, Arabic and Urdu blocks. These transcripts are auto-captions of Urdu
# speech, so company names appear transliterated and a Latin ticker check cannot
# see them.
NON_LATIN = re.compile(r'[\u0600-\u06FF\u0900-\u097F]')


# ------------------------------------------------------------------ helpers
def digits_only(text: str) -> str:
    return re.sub(r'[^0-9]', '', text or '')


def page_unit(text: str) -> str:
    return explicit_page_unit(text) or 'PKR'


def explicit_page_unit(text: str) -> str | None:
    """The unit a page states, or None when it says nothing.

    Continuation pages rarely repeat "Rupees in thousands", so only an explicit
    marker is evidence — otherwise every thousand-denominated fact on a second
    page looks like a unit error.
    """
    for unit, pattern in UNIT_MARKERS:
        if pattern.search(text or ''):
            return unit
    return None


def covered_items() -> set[str]:
    """Line items that an accounting identity already constrains."""
    used: set[str] = set()
    for _name, components, target, _detail in SIMPLE_CHECKS:
        used.add(target)
        used.update(item for item, _required in components)
    used.update(item for item, _required in EQUITY_COMPONENTS)
    used.update({'total_equity_and_liabilities', 'total_liabilities'})
    return used


def value_on_page(value: float, page_text: str) -> bool | None:
    """Is the number printed on the page the fact points at?

    Short values (EPS, per-share figures) are too easy to match by accident, so
    they are left untested rather than reported as verified.
    """
    whole = str(int(abs(value)))
    if len(whole) < 4:
        return None
    return whole in digits_only(page_text)


def conflict_key(row: dict[str, Any]) -> tuple:
    return (
        row.get('company_symbol'),
        str(row.get('period_end')),
        row.get('period_kind'),
        row.get('statement'),
        row.get('line_item'),
    )


def find_conflicts(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Facts for the same period and item that disagree across documents."""
    grouped: dict[tuple, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        grouped[conflict_key(row)].append(row)

    conflicts: dict[str, dict[str, Any]] = {}
    for group in grouped.values():
        documents = {row['source_document_id'] for row in group}
        if len(documents) < 2:
            continue
        values = [float(row['value']) for row in group]
        low, high = min(values), max(values)
        if low == 0 or abs(high - low) / abs(low) <= CONFLICT_TOLERANCE:
            continue
        for row in group:
            conflicts[str(row['id'])] = {
                'low': low,
                'high': high,
                'documents': len(documents),
            }
    return conflicts


def claim_tokens(text: str) -> set[str]:
    return {token for token in re.findall(r'[a-z0-9]+', (text or '').lower()) if len(token) > 2}


def similarity(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def find_duplicate_claims(claims: list[dict[str, Any]]) -> dict[str, str]:
    """Later claims that repeat an earlier one, keyed by the duplicate's id."""
    by_symbol: dict[str | None, list[dict[str, Any]]] = defaultdict(list)
    for claim in claims:
        by_symbol[claim.get('company_symbol')].append(claim)

    duplicates: dict[str, str] = {}
    for group in by_symbol.values():
        tokens = [(claim, claim_tokens(claim.get('claim') or '')) for claim in group]
        for index, (claim, claim_set) in enumerate(tokens):
            for earlier, earlier_set in tokens[:index]:
                if similarity(claim_set, earlier_set) >= DUPLICATE_SIMILARITY:
                    duplicates[str(claim['id'])] = str(earlier['id'])
                    break
    return duplicates


def transcript_is_latin(text: str) -> bool:
    latin = len(re.findall(r'[A-Za-z]', text or ''))
    other = len(NON_LATIN.findall(text or ''))
    if latin + other == 0:
        return True
    return other / (latin + other) < 0.2


def ticker_mentioned(symbol: str | None, company_name: str | None, text: str) -> bool:
    if not symbol:
        return True
    haystack = text or ''
    if re.search(rf'(?<![A-Za-z]){re.escape(symbol)}(?![A-Za-z])', haystack, re.I):
        return True
    for token in re.findall(r'[A-Za-z]{4,}', company_name or ''):
        if token.lower() not in NAME_STOPWORDS and token.lower() in haystack.lower():
            return True
    return False


def dividend_findings(
    row: dict[str, Any], known_symbols: set[str], today: date
) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    net = float(row.get('amount') or 0)
    gross = row.get('gross_amount')

    if net <= 0:
        findings.append({'rule': 'amount_positive', 'level': 'suspect',
                         'message': f'net amount is {net}'})
    if gross is not None and net and float(gross) < net:
        findings.append({'rule': 'gross_above_net', 'level': 'suspect',
                         'message': f'gross {float(gross):,.0f} is below net {net:,.0f}'})
    if not row.get('event_id'):
        findings.append({'rule': 'event_id_present', 'level': 'info',
                         'message': 'no statement event id — duplicates cannot be detected'})

    payment = row.get('payment_date')
    if payment:
        try:
            when = date.fromisoformat(str(payment)[:10])
            if when > today:
                findings.append({'rule': 'payment_not_future', 'level': 'suspect',
                                 'message': f'payment date {when} is in the future'})
        except ValueError:
            findings.append({'rule': 'payment_date_parses', 'level': 'suspect',
                             'message': f'payment date {payment!r} is not a date'})

    symbol = str(row.get('symbol') or '').upper()
    if symbol and symbol not in known_symbols:
        findings.append({'rule': 'symbol_known', 'level': 'suspect',
                         'message': f'{symbol} is not in companies'})
    return findings


def verdict_for(findings: list[dict[str, str]]) -> str:
    levels = {finding['level'] for finding in findings}
    if 'suspect' in levels:
        return 'suspect'
    return 'ok'


# ------------------------------------------------------------------- facts
def fact_findings(
    fact: dict[str, Any],
    page_text: str | None,
    conflict: dict[str, Any] | None,
    covered: set[str],
) -> list[dict[str, str]]:
    findings: list[dict[str, str]] = []
    value = float(fact['value'])

    if page_text is None:
        findings.append({'rule': 'page_available', 'level': 'suspect',
                         'message': f"page {fact.get('page_no')} is missing from the document"})
    else:
        found = value_on_page(value, page_text)
        if found is False:
            findings.append({
                'rule': 'value_on_page',
                'level': 'suspect',
                'message': f"{value:,.0f} is not printed on page {fact.get('page_no')}",
            })
        elif found is True:
            findings.append({'rule': 'value_on_page', 'level': 'ok',
                             'message': 'value appears on the cited page'})

        declared = explicit_page_unit(page_text)
        if declared and declared != fact.get('unit'):
            findings.append({
                'rule': 'unit_matches_page',
                'level': 'suspect',
                'message': f"stored as {fact.get('unit')} but the page states {declared}",
            })

    if conflict:
        findings.append({
            'rule': 'cross_document_conflict',
            'level': 'suspect',
            'message': (
                f'{conflict["documents"]} documents disagree: '
                f'{conflict["low"]:,.0f} to {conflict["high"]:,.0f}'
            ),
        })

    if fact.get('line_item') not in covered:
        findings.append({'rule': 'covered_by_identity', 'level': 'info',
                         'message': 'no accounting identity constrains this item'})
    return findings


# -------------------------------------------------------------------- run
def _upsert(db: Db, rows: list[dict[str, Any]]) -> int:
    if not rows:
        return 0
    for batch in chunks(rows, 100):
        db.insert(
            'review_suggestions',
            batch,
            on_conflict='user_id,item_type,item_id',
            merge_duplicates=True,
        )
    return len(rows)


def review_document(db: Db, owner: str, document_id: str) -> dict[str, Any]:
    documents = db.select('documents', '*', id=f'eq.{document_id}')
    if not documents:
        raise PermanentError(f'document {document_id} not found')
    document = documents[0]

    pages = db.select(
        'document_pages', 'page_no, text', document_id=f'eq.{document_id}'
    )
    page_text = {int(row['page_no']): row.get('text') or '' for row in pages}
    all_text = '\n'.join(row.get('text') or '' for row in pages)

    fact_columns = (
        'id, company_symbol, period_end, period_kind, statement, line_item, value, unit, '
        'page_no, source_document_id'
    )
    facts = db.select(
        'facts',
        fact_columns,
        source_document_id=f'eq.{document_id}',
        user_id=f'eq.{owner}',
    )
    symbol_facts = (
        db.select(
            'facts',
            fact_columns,
            company_symbol=f"eq.{document.get('symbol')}",
            user_id=f'eq.{owner}',
        )
        if document.get('symbol')
        else facts
    )
    conflicts = find_conflicts(symbol_facts)
    covered = covered_items()

    rows: list[dict[str, Any]] = []
    for fact in facts:
        findings = fact_findings(
            fact,
            page_text.get(int(fact['page_no'])) if fact.get('page_no') else None,
            conflicts.get(str(fact['id'])),
            covered,
        )
        rows.append(
            {
                'user_id': owner,
                'item_type': 'fact',
                'item_id': fact['id'],
                'verdict': verdict_for(findings),
                'findings': findings,
                'checked_at': utc_now(),
            }
        )

    claims = db.select(
        'claims',
        'id, company_symbol, claim, quote, verification, source_document_id',
        source_document_id=f'eq.{document_id}',
        user_id=f'eq.{owner}',
    )
    if claims:
        symbol_claims = db.select(
            'claims', 'id, company_symbol, claim', user_id=f'eq.{owner}'
        )
        duplicates = find_duplicate_claims(symbol_claims)
        companies = {
            str(row['symbol']).upper(): row.get('name')
            for row in db.select('companies', 'symbol, name')
        }
        latin_transcript = transcript_is_latin(all_text)
        for claim in claims:
            findings: list[dict[str, str]] = []
            if claim.get('verification') == 'needs_review' or not claim.get('quote'):
                findings.append({'rule': 'quote_located', 'level': 'suspect',
                                 'message': 'the quote could not be found in the transcript'})
            symbol = str(claim.get('company_symbol') or '').upper() or None
            if symbol and not latin_transcript:
                findings.append({
                    'rule': 'ticker_unverifiable',
                    'level': 'info',
                    'message': (
                        f'transcript is not in Latin script, so {symbol} cannot be checked here'
                    ),
                })
            elif symbol and not ticker_mentioned(symbol, companies.get(symbol), all_text):
                findings.append({'rule': 'ticker_mentioned', 'level': 'suspect',
                                 'message': f'{symbol} is never named in this transcript'})
            original = duplicates.get(str(claim['id']))
            if original:
                findings.append({'rule': 'duplicate_claim', 'level': 'suspect',
                                 'message': f'repeats claim {original[:8]}'})
            rows.append(
                {
                    'user_id': owner,
                    'item_type': 'claim',
                    'item_id': claim['id'],
                    'verdict': 'duplicate' if original else verdict_for(findings),
                    'findings': findings,
                    'checked_at': utc_now(),
                }
            )

    theses = db.select(
        'company_theses',
        'id, company_symbol, status, validation',
        company_symbol=f"eq.{document.get('symbol')}",
        user_id=f'eq.{owner}',
    )
    for thesis in theses:
        unknown = (thesis.get('validation') or {}).get('unknown_numbers') or []
        findings = (
            [{
                'rule': 'numbers_from_input',
                'level': 'suspect',
                'message': (
                    'thesis quotes numbers that were not in its input: '
                    + ', '.join(unknown)
                ),
            }]
            if unknown
            else [{'rule': 'numbers_from_input', 'level': 'ok',
                   'message': 'every number traces back to the input'}]
        )
        rows.append(
            {
                'user_id': owner,
                'item_type': 'thesis',
                'item_id': thesis['id'],
                'verdict': verdict_for(findings),
                'findings': findings,
                'checked_at': utc_now(),
            }
        )

    written = _upsert(db, rows)
    log.info('review %s: %d item(s) checked', document.get('symbol') or document_id, written)
    return {
        'documentId': document_id,
        'facts': len(facts),
        'claims': len(claims),
        'theses': len(theses),
        'flagged': sum(1 for row in rows if row['verdict'] != 'ok'),
    }


def review_dividends(db: Db, owner: str) -> dict[str, Any]:
    dividends = db.select(
        'dividends',
        'id, symbol, amount, gross_amount, payment_date, event_id',
        user_id=f'eq.{owner}',
        limit=1000,
    )
    known = {str(row['symbol']).upper() for row in db.select('companies', 'symbol')}
    today = date.today()

    rows = [
        {
            'user_id': owner,
            'item_type': 'dividend',
            'item_id': row['id'],
            'verdict': verdict_for(findings := dividend_findings(row, known, today)),
            'findings': findings,
            'checked_at': utc_now(),
        }
        for row in dividends
    ]
    written = _upsert(db, rows)
    log.info('review dividends: %d checked', written)
    return {
        'dividends': written,
        'flagged': sum(1 for row in rows if row['verdict'] != 'ok'),
    }


def handle_review(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    owner = resolve_owner(db, settings, payload)

    if payload.get('dividends'):
        return review_dividends(db, owner)

    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('review job needs documentId or dividends=true')
    return review_document(db, owner, str(document_id))
