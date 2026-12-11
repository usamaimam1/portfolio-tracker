"""Document pipeline: register filings, download PDFs, extract page text."""

from __future__ import annotations

import io
import logging
import re
from datetime import datetime, timezone
from typing import Any

import pdfplumber
import requests

from . import psx
from .config import Settings
from .db import Db, DbError, chunks, in_filter

log = logging.getLogger(__name__)

RETRYABLE_STATES = ('registered', 'failed')
TEXT_PAGE_MIN_CHARS = 40


class PermanentError(Exception):
    """Retrying will not help (missing row, corrupt file, bad payload)."""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --------------------------------------------------------------------- jobs
def enqueue_job(
    db: Db,
    kind: str,
    payload: dict[str, Any],
    *,
    user_id: str | None = None,
) -> str | None:
    """Queue a job, skipping it when the same document already has one pending."""
    document_id = payload.get('documentId')
    if document_id:
        pending = db.select(
            'jobs',
            'id',
            kind=f'eq.{kind}',
            status='in.(queued,running)',
            **{'payload->>documentId': f'eq.{document_id}'},
        )
        if pending:
            return str(pending[0]['id'])

    rows = db.insert(
        'jobs',
        {'user_id': user_id, 'kind': kind, 'payload': payload},
    )
    return str(rows[0]['id']) if rows else None


# ----------------------------------------------------------------- discover
def discover_documents(db: Db, session: requests.Session, symbol: str) -> dict[str, Any]:
    index = psx.fetch_filing_index(session, symbol)

    try:
        db.insert('companies', {'symbol': symbol}, on_conflict='symbol', ignore_duplicates=True)
    except DbError as exc:
        log.warning('could not upsert company %s: %s', symbol, exc)

    known: set[str] = set()
    ids = [f.external_id for f in index.filings]
    for batch in chunks(ids, 50):
        rows = db.select(
            'documents',
            'external_id',
            source_system='eq.psx_financials',
            external_id=in_filter(batch),
        )
        known.update(str(row['external_id']) for row in rows if row.get('external_id'))

    missing = [f for f in index.filings if f.external_id not in known]
    registered = 0
    for filing in missing:
        try:
            db.insert('documents', psx.filing_to_document_row(filing, symbol))
            registered += 1
        except DbError as exc:
            # A concurrent discover registered it first; that is fine.
            log.debug('skip %s %s: %s', symbol, filing.external_id, exc)

    return {
        'symbol': symbol,
        'discovered': len(index.filings),
        'registered': registered,
        'already_known': len(known),
        'unlinkable': index.skipped,
    }


# ----------------------------------------------------------------- download
def handle_download(
    db: Db, settings: Settings, job: dict[str, Any], session: requests.Session
) -> dict[str, Any]:
    payload = job.get('payload') or {}
    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('download_document job has no documentId')

    rows = db.select('documents', '*', id=f'eq.{document_id}')
    if not rows:
        raise PermanentError(f'document {document_id} not found')
    doc = rows[0]

    force = bool(payload.get('force'))
    if not force and doc['parse_state'] not in RETRYABLE_STATES:
        return {'documentId': document_id, 'skipped': f"already {doc['parse_state']}"}

    external_id = doc.get('external_id')
    if not external_id:
        raise PermanentError(f'document {document_id} has no external id')

    url = doc.get('source_url') or (
        f'{psx.PSX_FINANCIALS_ORIGIN}/lib/DownloadPDF.php?id={external_id}'
    )

    log.info('downloading %s %s', doc.get('symbol'), external_id)
    body = psx.download_filing(
        session,
        url,
        connect_timeout_s=settings.connect_timeout_s,
        idle_timeout_s=settings.idle_timeout_s,
        deadline_s=settings.download_deadline_s,
        max_bytes=settings.max_download_bytes,
    )

    content_type = psx.sniff_content_type(body)
    if not content_type:
        _record_fetch_error(db, document_id, 'Downloaded file is neither PDF nor HTML')
        raise PermanentError('Downloaded file is neither PDF nor HTML')

    checksum = psx.sha256_hex(body)
    ext = {'application/pdf': 'pdf', 'text/html': 'html'}.get(content_type, 'txt')
    storage_path = psx.filing_storage_path(
        doc.get('symbol') or 'UNKNOWN',
        external_id,
        doc.get('fiscal_year'),
        doc.get('published_at'),
        checksum,
        ext,
    )

    db.upload_object(storage_path, body, content_type)
    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {
            'storage_path': storage_path,
            'checksum': checksum,
            'fetched_at': utc_now(),
            'updated_at': utc_now(),
            'parse_state': 'fetched',
            'parse_error': None,
            'page_count': None,
        },
    )

    parse_job = enqueue_job(
        db,
        'parse_document',
        {
            'documentId': document_id,
            'symbol': doc.get('symbol'),
            'storagePath': storage_path,
            'requestedBy': payload.get('requestedBy'),
        },
        user_id=payload.get('requestedBy'),
    )

    log.info(
        'stored %s %s (%d bytes) -> %s',
        doc.get('symbol'),
        external_id,
        len(body),
        storage_path,
    )
    return {
        'documentId': document_id,
        'bytes': len(body),
        'checksum': checksum,
        'storagePath': storage_path,
        'contentType': content_type,
        'parseJobId': parse_job,
    }


def _record_fetch_error(db: Db, document_id: str, message: str) -> None:
    retryable = bool(re.search(r'budget|timeout|truncated|Connection|No data', message))
    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {
            'parse_state': 'registered' if retryable else 'failed',
            'parse_error': message[:500],
            'updated_at': utc_now(),
        },
    )


# -------------------------------------------------------------------- parse
def extract_pages(body: bytes, max_pages: int) -> tuple[list[dict[str, Any]], int]:
    """Pull text per page. `has_tables` uses ruling lines as a cheap proxy.

    Returns the parsed pages and the document's real page count, so a truncated
    parse can say how much it skipped instead of silently claiming 600 pages.
    """
    pages: list[dict[str, Any]] = []
    try:
        pdf = pdfplumber.open(io.BytesIO(body))
    except Exception as exc:  # pdfminer raises a variety of errors
        raise PermanentError(f'Could not open PDF: {exc}') from exc

    with pdf:
        total_pages = len(pdf.pages)
        for number, page in enumerate(pdf.pages, start=1):
            if number > max_pages:
                break
            try:
                text = page.extract_text() or ''
            except Exception as exc:  # one bad page should not lose the document
                log.warning('page %d text extraction failed: %s', number, exc)
                text = ''
            try:
                has_tables = (len(page.lines) + len(page.rects)) > 8
            except Exception:
                has_tables = False
            pages.append(
                {
                    'page_no': number,
                    'text': text or None,
                    'is_scanned': len(text.strip()) < TEXT_PAGE_MIN_CHARS,
                    'has_tables': has_tables,
                }
            )
    return pages, total_pages


def handle_parse(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('parse_document job has no documentId')

    rows = db.select('documents', '*', id=f'eq.{document_id}')
    if not rows:
        raise PermanentError(f'document {document_id} not found')
    doc = rows[0]

    storage_path = doc.get('storage_path') or payload.get('storagePath')
    if not storage_path:
        raise PermanentError(f'document {document_id} has no stored file — download it first')

    log.info('parsing %s %s', doc.get('symbol'), storage_path)
    body = db.download_object(storage_path)
    pages, total_pages = extract_pages(body, settings.max_pages)

    if not pages:
        raise PermanentError('PDF has no pages')

    db.delete('document_pages', {'document_id': f'eq.{document_id}'})
    for batch in chunks(pages, 100):
        db.insert(
            'document_pages',
            [{'document_id': document_id, **page} for page in batch],
        )

    text_pages = sum(1 for page in pages if not page['is_scanned'])
    scanned_share = 1 - (text_pages / len(pages))

    notes: list[str] = []
    if scanned_share > 0.5:
        notes.append(f'{int(scanned_share * 100)}% of pages have no text layer — OCR required')
    if total_pages > len(pages):
        notes.append(f'parsed the first {len(pages)} of {total_pages} pages')

    state = 'needs_review' if scanned_share > 0.5 else 'parsed'

    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {
            'page_count': total_pages,
            'parse_state': state,
            'parse_error': '; '.join(notes) or None,
            'updated_at': utc_now(),
        },
    )

    log.info(
        'parsed %s: %d of %d pages, %d with text',
        storage_path,
        len(pages),
        total_pages,
        text_pages,
    )
    return {
        'documentId': document_id,
        'pages': len(pages),
        'totalPages': total_pages,
        'textPages': text_pages,
        'state': state,
    }
