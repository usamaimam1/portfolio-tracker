"""PSX filing index and document download.

Pure parsing helpers live next to the HTTP calls they describe so the tests can
cover the rules without touching the network.

Two facts about PSX drive the download code:

* Documents are served at roughly 10-20 KB/s per connection. A 3 MB statement
  takes about six minutes.
* The server streams the body and then *parks* the chunked connection. A client
  that waits for the stream to end waits forever, so we stop on an idle gap and
  validate the PDF trailer instead.
"""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass, field
from typing import Any

import requests

PSX_FINANCIALS_ORIGIN = 'https://financials.psx.com.pk'
PSX_FILING_INDEX_URL = f'{PSX_FINANCIALS_ORIGIN}/annQtrStmts.php'

DPS_DOCUMENT_URL = 'https://dps.psx.com.pk/download/document/{id}.pdf'

PSX_HEADERS = {
    'User-Agent': (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
        '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    ),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://dps.psx.com.pk/',
}

DOC_KINDS = {'annual', 'q1', 'q2', 'q3', 'q4', 'announcement', 'transcript', 'note', 'other'}


class DownloadError(Exception):
    """A download failed. `retryable` tells the queue whether to try again."""

    def __init__(self, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass
class Filing:
    external_id: str
    source_url: str
    label: str
    doc_kind: str
    title: str
    period_end: str | None
    fiscal_year: int | None
    quarter: int | None
    published_at: str | None


@dataclass
class FilingIndex:
    symbol: str
    filings: list[Filing] = field(default_factory=list)
    skipped: int = 0


def extract_external_id(reports_html: str) -> str | None:
    """PSX puts the document id in the anchor href, in one of two shapes."""
    download = re.search(r'DownloadPDF\.php\?id=([^"\'&\s]+)', reports_html, re.I)
    if download:
        return download.group(1).strip()
    dps = re.search(r'download/document/([^"\'&\s]+?)\.pdf', reports_html, re.I)
    if dps:
        return dps.group(1).strip()
    return None


def quarter_from_date(iso_date: str) -> int | None:
    try:
        month = int(iso_date[5:7])
    except ValueError:
        return None
    return {3: 1, 6: 2, 9: 3, 12: 4}.get(month)


def classify_period(period_ended: str, label: str) -> dict[str, Any]:
    """Map a PSX period *end date* to a document kind.

    PSX publishes period end dates, not fiscal labels, so the quarter is the
    calendar quarter of that date. For a December year-end company that matches
    the fiscal quarter; for others the mapping happens when the parser reads the
    fiscal year off the statement.
    """
    date_match = re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})', period_ended or '')
    if date_match:
        fiscal_year = int(date_match.group(1))
        if re.search(r'annual|yearly', label or '', re.I):
            return {
                'doc_kind': 'annual',
                'period_end': period_ended,
                'fiscal_year': fiscal_year,
                'quarter': None,
            }
        quarter = quarter_from_date(period_ended)
        return {
            'doc_kind': f'q{quarter}' if quarter else 'other',
            'period_end': period_ended,
            'fiscal_year': fiscal_year,
            'quarter': quarter,
        }

    year_only = re.fullmatch(r'(\d{4})', period_ended or '')
    if year_only:
        return {
            'doc_kind': 'annual',
            'period_end': None,
            'fiscal_year': int(year_only.group(1)),
            'quarter': None,
        }

    return {'doc_kind': 'other', 'period_end': None, 'fiscal_year': None, 'quarter': None}


def _strip_tags(html: str) -> str:
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', html)).strip()


def parse_filing_index(payload: Any, symbol: str) -> FilingIndex:
    if not isinstance(payload, list):
        raise ValueError(f'Unexpected PSX filing index response for {symbol}: expected a list')

    index = FilingIndex(symbol=symbol)
    for raw in payload:
        if not isinstance(raw, dict):
            index.skipped += 1
            continue

        reports_html = str(raw.get('Reports') or raw.get('reports') or '')
        external_id = extract_external_id(reports_html)
        if not external_id:
            index.skipped += 1
            continue

        label = _strip_tags(reports_html)[:40] or 'Filing'
        period_ended = str(raw.get('period_ended') or raw.get('periodEnded') or '').strip()
        posted = str(raw.get('posting_date') or raw.get('postingDate') or '').strip()
        is_date = bool(re.fullmatch(r'\d{4}-\d{2}-\d{2}', posted))
        published_at = f'{posted}T00:00:00.000Z' if is_date else None

        period = classify_period(period_ended, label)
        index.filings.append(
            Filing(
                external_id=external_id,
                source_url=f'{PSX_FINANCIALS_ORIGIN}/lib/DownloadPDF.php?id={external_id}',
                label=label,
                title=(
                    f'{symbol} {label} '
                    f'{period["period_end"] or period["fiscal_year"] or external_id}'
                ),
                published_at=published_at,
                **period,
            )
        )

    return index


def filing_to_document_row(filing: Filing, symbol: str) -> dict[str, Any]:
    return {
        'symbol': symbol,
        'doc_kind': filing.doc_kind,
        'title': filing.title,
        'source_system': 'psx_financials',
        'external_id': filing.external_id,
        'source_url': filing.source_url,
        'period_end': filing.period_end,
        'fiscal_year': filing.fiscal_year,
        'quarter': filing.quarter,
        'consolidated': None,
        'published_at': filing.published_at,
        'parse_state': 'registered',
    }


def filing_storage_path(
    symbol: str,
    external_id: str,
    fiscal_year: int | None,
    published_at: str | None,
    checksum: str,
    ext: str = 'pdf',
) -> str:
    """Must stay byte-identical to `filingStoragePath` in the Netlify functions.

    Both writers share one bucket, so a document fetched by either path has to
    land on the same key for a given checksum.
    """
    safe_symbol = re.sub(r'[^A-Za-z0-9._-]+', '_', symbol or '') or 'UNKNOWN'
    safe_id = re.sub(r'[^A-Za-z0-9._-]+', '_', external_id or '')[:80] or 'filing'
    year = fiscal_year or (published_at[:4] if published_at else None) or 'unknown'
    return f'{safe_symbol}/{year}/{safe_id}-{checksum[:10]}.{ext}'


def sha256_hex(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def sniff_content_type(body: bytes) -> str | None:
    """Trust the bytes, not the header: PSX serves WAF error pages with a 200."""
    if body.startswith(b'%PDF-'):
        return 'application/pdf'
    head = body[:1024].lower()
    if b'<html' in head or b'<!doctype html' in head:
        return 'text/html'
    if body and b'\x00' not in head:
        return 'text/plain'
    return None


def looks_complete(body: bytes) -> tuple[bool, str]:
    """Return (complete, reason). A PDF without %%EOF is a truncated transfer."""
    if body.startswith(b'%PDF-'):
        if b'%%EOF' in body[-1024:]:
            return True, 'pdf'
        return False, f'PDF truncated ({len(body)} bytes, no %%EOF trailer)'
    if len(body) < 64:
        return False, f'body too short ({len(body)} bytes)'
    return True, 'other'


def probe_filing_size(session: requests.Session, external_id: str, timeout: int = 25) -> int | None:
    """Ask the DPS mirror how big a filing is, without downloading it.

    PSX cuts a download after roughly six megabytes or eleven minutes, so a
    filing above that ceiling can never arrive. Checking first turns an
    eleven-minute attempt into a one-second HEAD.
    """
    url = DPS_DOCUMENT_URL.format(id=external_id)
    try:
        response = session.head(url, headers=PSX_HEADERS, timeout=timeout, allow_redirects=True)
    except requests.RequestException:
        return None
    if response.status_code != 200:
        return None
    length = response.headers.get('content-length')
    if not length or not length.isdigit():
        return None
    return int(length)


def fetch_filing_index(session: requests.Session, symbol: str, timeout: int = 25) -> FilingIndex:
    response = session.post(
        PSX_FILING_INDEX_URL,
        headers={
            **PSX_HEADERS,
            'Accept': 'application/json, text/javascript, */*; q=0.01',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            'Origin': PSX_FINANCIALS_ORIGIN,
            'Referer': f'{PSX_FINANCIALS_ORIGIN}/',
        },
        data={'name': 'get_comp_data', 'smbCode': symbol},
        timeout=timeout,
    )
    if response.status_code != 200:
        raise DownloadError(f'PSX filing index failed for {symbol} ({response.status_code})')
    try:
        payload = response.json()
    except ValueError as exc:
        raise DownloadError(
            f'PSX filing index returned non-JSON for {symbol}: {response.text[:120]}',
            retryable=False,
        ) from exc
    return parse_filing_index(payload, symbol)


def download_filing(
    session: requests.Session,
    url: str,
    *,
    connect_timeout_s: int = 20,
    idle_timeout_s: int = 30,
    deadline_s: int = 900,
    max_bytes: int = 20 * 1024 * 1024,
) -> bytes:
    """Download one document, tolerating PSX's parked connections."""
    started = time.monotonic()
    buffer = bytearray()

    try:
        response = session.get(
            url,
            headers={**PSX_HEADERS, 'Accept': 'application/pdf,text/html,*/*'},
            stream=True,
            timeout=(connect_timeout_s, idle_timeout_s),
            allow_redirects=True,
        )
    except requests.RequestException as exc:
        raise DownloadError(f'Request failed: {exc}') from exc

    try:
        if response.status_code != 200:
            raise DownloadError(f'Download failed ({response.status_code}) from {url}')

        declared = int(response.headers.get('content-length') or 0)
        if declared > max_bytes:
            raise DownloadError(f'Document is {declared} bytes, over the {max_bytes} byte limit')

        try:
            for chunk in response.iter_content(64 * 1024):
                if chunk:
                    buffer.extend(chunk)
                    if len(buffer) > max_bytes:
                        raise DownloadError(f'Document exceeds the {max_bytes} byte limit')
                    if declared and len(buffer) >= declared:
                        break
                if time.monotonic() - started > deadline_s:
                    raise DownloadError(f'Download exceeded the {deadline_s}s budget')
        except requests.exceptions.ReadTimeout:
            # PSX sent the file and parked the socket: no more bytes will come.
            if not buffer:
                raise DownloadError('No data received before the read timeout') from None
        except requests.exceptions.ChunkedEncodingError as exc:
            if not buffer:
                raise DownloadError(f'Connection dropped before any data: {exc}') from exc
    finally:
        response.close()

    if not buffer:
        raise DownloadError('Download returned an empty body')

    body = bytes(buffer)
    complete, reason = looks_complete(body)
    if not complete:
        raise DownloadError(reason)
    return body
