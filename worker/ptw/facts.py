"""Choosing the facts a valuation, a thesis, and a stance are all based on."""

from __future__ import annotations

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
