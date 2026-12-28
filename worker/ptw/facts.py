"""Choosing the facts a valuation, a thesis, and a stance are all based on."""

from __future__ import annotations

from datetime import date
from typing import Any

from .db import Db

UNIT_SCALE = {'PKR': 1.0, 'PKR_000': 1_000.0, 'PKR_M': 1_000_000.0}


def in_rupees(row: dict[str, Any]) -> float:
    """A fact's value in rupees, using the unit stored on that fact."""
    return float(row['value']) * UNIT_SCALE[row['unit']]


def latest_facts(db: Db, user_id: str, symbol: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The latest full year's facts, from one filing.

    Facts a reviewer rejected are never used. When several filings cover the same
    year (consolidated and separate accounts, say) one is chosen, because mixing
    one filing's profit with another's equity describes no real company.
    """
    rows = db.select(
        'facts',
        'id, line_item, value, unit, period_end, period_kind, statement, source_document_id, '
        'verification',
        user_id=f'eq.{user_id}',
        company_symbol=f'eq.{symbol}',
        period_kind='eq.A',
        verification='not.in.(rejected,superseded)',
        order='period_end.desc,id.asc',
    )
    # A single quarter is not a valuation base: an EPS of one quarter would look
    # like a dear stock. Use the latest full year, even when a newer quarter exists.
    if not rows:
        return [], {}

    latest_period = max(row['period_end'] for row in rows)
    by_document: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        if row['period_end'] == latest_period:
            by_document.setdefault(str(row['source_document_id']), []).append(row)

    def usefulness(document_id: str) -> tuple[bool, int, str]:
        facts = by_document[document_id]
        has_profit = any(row['line_item'] == 'profit_after_tax' for row in facts)
        return has_profit, len(facts), document_id

    document_id = max(by_document, key=usefulness)
    return by_document[document_id], {
        'period_end': latest_period,
        'period_kind': 'A',
        'document_id': document_id,
    }


def valuation_basis(
    db: Db, user_id: str, symbol: str
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The latest full year's facts, and the period a valuation should cover.

    When a later interim report gives this year's and last year's year to date, the
    period is the 12 months to that report and `interim` holds its figures.
    """
    facts, period = latest_facts(db, user_id, symbol)
    if not facts:
        return [], {}
    interim = _latest_interim(db, user_id, symbol, str(period['period_end']))
    documents = [period['document_id']]
    if interim:
        documents.append(interim['document_id'])
    return facts, {
        'period_end': interim['period_end'] if interim else period['period_end'],
        'annual_end': period['period_end'],
        'documents': documents,
        'interim': interim,
    }


def _latest_interim(
    db: Db, user_id: str, symbol: str, annual_end: str
) -> dict[str, Any] | None:
    start = date.fromisoformat(annual_end)
    rows = db.select(
        'year_to_date',
        'document_id, period_end, months, figures',
        user_id=f'eq.{user_id}',
        company_symbol=f'eq.{symbol}',
        order='period_end.desc,document_id.asc',
    )
    for row in sorted(rows, key=lambda row: str(row['period_end']), reverse=True):
        end = date.fromisoformat(str(row['period_end']))
        # It must start where the full year stopped, or months would be missed or
        # counted twice.
        if (end.year - start.year) * 12 + end.month - start.month != row['months']:
            continue
        rejected = db.select(
            'facts',
            'id',
            user_id=f'eq.{user_id}',
            source_document_id=f"eq.{row['document_id']}",
            line_item='eq.profit_after_tax',
            verification='eq.rejected',
            limit=1,
        )
        if not rejected:
            return row
    return None


def profit_covered(facts: list[dict[str, Any]], period: dict[str, Any]) -> float | None:
    """Profit in rupees over the period `valuation_basis` chose."""
    profit = next((in_rupees(f) for f in facts if f['line_item'] == 'profit_after_tax'), None)
    if profit is None or not period['interim']:
        return profit
    to_date = period['interim']['figures']['profit_after_tax']
    return profit + to_date['current'] - to_date['prior']
