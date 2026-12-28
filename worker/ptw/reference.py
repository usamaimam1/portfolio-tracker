"""A second opinion on our figures, from the PSX company page.

Extraction can be internally consistent and still wrong: a statement read from
the wrong year, or earnings per share from before a split. The numbers here never
feed a valuation. They only give reasons not to trust one.
"""

from __future__ import annotations

import html
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import requests

from . import psx
from .db import Db
from .facts import in_rupees

log = logging.getLogger(__name__)

COMPANY_URL = 'https://dps.psx.com.pk/company/{symbol}'
MAX_AGE = timedelta(days=7)
# Rounding and restatements stay inside 2%. Shares get more room, because a small
# issue (a merger, employee options) does not distort per-share figures much.
FIGURE_TOLERANCE = 0.02
SHARES_TOLERANCE = 0.05
# No split or bonus changes the share count this many times over.
UNIT_ERROR = 50
# One newer quarter is normal; two means the annual figures are half a year old.
MAX_NEWER_QUARTERS = 1

ANNUAL_ROWS = {'Sales': 'sales', 'Profit after Taxation': 'profit', 'EPS': 'eps'}


def _text(fragment: str) -> str:
    return html.unescape(re.sub(r'<[^>]+>', '', fragment)).strip()


def _number(text: str) -> float | None:
    core = text.replace(',', '').strip()
    negative = core.startswith('(') and core.endswith(')')
    try:
        value = float(core.strip('()'))
    except ValueError:
        return None
    return -value if negative else value


def _panel(section: str, name: str) -> tuple[list[str], dict[str, list[str]]]:
    """Column headings and rows of one tab in the Financials section."""
    match = re.search(
        rf'class="tabs__panel" data-name="{name}">(.*?)</table>', section, re.S
    )
    if not match:
        return [], {}
    table = match.group(1)
    headings = [_text(cell) for cell in re.findall(r'<th[^>]*>(.*?)</th>', table, re.S)][1:]
    rows: dict[str, list[str]] = {}
    for row in re.findall(r'<tr[^>]*>(.*?)</tr>', table, re.S):
        cells = [_text(cell) for cell in re.findall(r'<td[^>]*>(.*?)</td>', row, re.S)]
        if cells:
            rows[cells[0]] = cells[1:]
    return headings, rows


def parse_company_page(page: str) -> dict[str, Any]:
    start = page.find('id="financials"')
    section = page[start:] if start >= 0 else ''
    years, rows = _panel(section, 'Annual')
    annual: dict[str, dict[str, float]] = {}
    for index, year in enumerate(years):
        figures = {}
        for label, key in ANNUAL_ROWS.items():
            cells = rows.get(label, [])
            value = _number(cells[index]) if index < len(cells) else None
            if value is not None:
                figures[key] = value
        if re.fullmatch(r'\d{4}', year) and figures:
            annual[year] = figures

    quarters, _rows = _panel(section, 'Quarterly')
    shares = re.search(r'>Shares</div>\s*<div class="stats_value">([\d,]+)<', page)
    return {
        'shares': _number(shares.group(1)) if shares else None,
        'annual': annual,
        'quarters': [label for label in quarters if re.fullmatch(r'Q[1-4] \d{4}', label)],
    }


def is_fresh(row: dict[str, Any] | None, now: datetime) -> bool:
    if not row:
        return False
    return now - datetime.fromisoformat(str(row['fetched_at'])) <= MAX_AGE


def refresh(db: Db, session: requests.Session, symbol: str) -> None:
    """Fetch the company page unless a recent copy is stored. Never raises.

    A failure leaves the old copy to age out, and the stance then says that the
    figures could not be confirmed.
    """
    now = datetime.now(timezone.utc)
    try:
        rows = db.select('company_reference', '*', symbol=f'eq.{symbol}', limit=1)
        if is_fresh(rows[0] if rows else None, now):
            return
        response = session.get(
            COMPANY_URL.format(symbol=symbol), headers=psx.PSX_HEADERS, timeout=30
        )
        response.raise_for_status()
        parsed = parse_company_page(response.text)
        if not parsed['annual']:
            log.warning('no financials on the PSX page for %s', symbol)
            return
        db.insert(
            'company_reference',
            {'symbol': symbol, **parsed, 'fetched_at': now.isoformat()},
            on_conflict='symbol',
            merge_duplicates=True,
        )
    except Exception as exc:  # the second opinion is optional; the stance copes
        log.warning('could not refresh the PSX figures for %s: %s', symbol, exc)


def _differs(ours: float, theirs: float, tolerance: float) -> bool:
    return abs(ours - theirs) > tolerance * max(abs(theirs), 1e-9)


def problems(
    row: dict[str, Any] | None,
    *,
    facts: list[dict[str, Any]],
    year: int,
    shares: float | None,
    now: datetime,
) -> list[str]:
    """Reasons the valued figures should not be acted on, most serious first."""
    if not row or not is_fresh(row, now):
        return ['its figures have not been confirmed against PSX in the last 7 days']

    found: list[str] = []
    theirs = row.get('shares')
    if not shares or not theirs:
        found.append('its share count could not be confirmed against PSX')
    elif not 1 / UNIT_ERROR < shares / float(theirs) < UNIT_ERROR:
        found.append(
            f'PSX shows {float(theirs):,.0f} shares but the report implies {shares:,.0f}, '
            f'which points to a units mistake (rupees against thousands)'
        )
    elif _differs(shares, float(theirs), SHARES_TOLERANCE):
        found.append(
            f'PSX shows {float(theirs):,.0f} shares but the report implies {shares:,.0f}, '
            f'so a split, bonus or new issue makes its per-share figures unusable'
        )

    published = (row.get('annual') or {}).get(str(year))
    if not published:
        found.append(f'PSX has no {year} results to confirm its figures against')
    else:
        ours = {fact['line_item']: in_rupees(fact) for fact in facts}
        if 'eps' not in ours or 'eps' not in published:
            found.append(f'its {year} EPS could not be confirmed against PSX')
        for item, key, scale, label in (
            ('revenue', 'sales', 1000.0, 'revenue'),
            ('profit_after_tax', 'profit', 1000.0, 'profit'),
            ('eps', 'eps', 1.0, 'EPS'),
        ):
            if item not in ours or key not in published:
                continue
            expected = float(published[key]) * scale
            if _differs(ours[item], expected, FIGURE_TOLERANCE):
                found.append(
                    f'{label} for {year} is {ours[item]:,.2f} here but {expected:,.2f} on PSX'
                )

    newer_years = [int(label) for label in row.get('annual') or {} if int(label) > year]
    newer_quarters = [q for q in row.get('quarters') or [] if int(q.split()[1]) > year]
    if newer_years:
        found.append(f'full-year {max(newer_years)} results are out but not used yet')
    elif len(newer_quarters) > MAX_NEWER_QUARTERS:
        found.append(f'{len(newer_quarters)} newer quarters are out but not used yet')
    return found
