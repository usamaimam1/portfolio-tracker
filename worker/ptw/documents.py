"""Document pipeline: register filings, download PDFs, extract page text."""

from __future__ import annotations

import io
import logging
import re
from datetime import datetime, timezone
from typing import Any

import pdfplumber
import requests

from . import ocr, psx
from .config import Settings
from .db import Db, DbError, chunks, in_filter
from .extract import apply_confidence, extract_statement_facts, run_checks

log = logging.getLogger(__name__)

RETRYABLE_STATES = ('registered', 'failed')
PARSED_STATES = ('parsed', 'extracted', 'needs_review')
TEXT_PAGE_MIN_CHARS = 40


class PermanentError(Exception):
    """Retrying will not help (missing row, corrupt file, bad payload)."""


CONTROL_CHARS = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


def sanitize_text(text: str) -> str:
    """Drop characters Postgres refuses to store.

    PDF text layers routinely contain NULs and form feeds; PostgREST rejects the
    whole page insert with `unsupported Unicode escape sequence` if one survives.
    """
    return CONTROL_CHARS.sub('', text or '')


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

    size = psx.probe_filing_size(session, str(external_id))
    if size is not None and size > settings.max_transport_bytes:
        message = (
            f'too large for transport: {size / 1_048_576:.1f} MB exceeds the '
            f'{settings.max_transport_bytes / 1_048_576:.0f} MB ceiling'
        )
        db.update(
            'documents',
            {'id': f'eq.{document_id}'},
            {'parse_state': 'failed', 'parse_error': message, 'updated_at': utc_now()},
        )
        raise psx.DownloadError(message, retryable=False)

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
                    'text': sanitize_text(text) or None,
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

    recovered = 0
    if settings.ocr_enabled:
        pages, recovered = ocr.fill_scanned_pages(
            pages, body, max_pages=settings.ocr_max_pages, psm=settings.ocr_psm
        )
        if recovered:
            log.info('OCR recovered %d page(s) in %s', recovered, storage_path)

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

    extract_job = enqueue_job(
        db,
        'extract_facts',
        {
            'documentId': document_id,
            'symbol': doc.get('symbol'),
            'requestedBy': payload.get('requestedBy'),
        },
        user_id=payload.get('requestedBy'),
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
        'extractJobId': extract_job,
    }


# ------------------------------------------------------------------ extract
def resolve_owner(db: Db, settings: Settings, payload: dict[str, Any]) -> str:
    """Facts are user-scoped; work out whose they are.

    A job triggered from the app carries the requesting user. A scheduled or
    backfilled job carries nobody, so fall back to the configured owner and
    finally to the single account this deployment runs.
    """
    candidate = payload.get('requestedBy') or settings.facts_owner_user_id
    if candidate:
        return str(candidate)

    result = db.rpc('single_owner_user_id', {})
    if isinstance(result, str) and result:
        return result
    if isinstance(result, list) and result and isinstance(result[0], str):
        return result[0]

    raise PermanentError(
        'cannot tell which user owns these facts — set FACTS_OWNER_USER_ID'
    )


def handle_extract(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('extract_facts job has no documentId')

    rows = db.select('documents', '*', id=f'eq.{document_id}')
    if not rows:
        raise PermanentError(f'document {document_id} not found')
    doc = rows[0]

    if doc['parse_state'] not in PARSED_STATES:
        raise PermanentError(f"document {document_id} is {doc['parse_state']}, parse it first")

    pages = db.select(
        'document_pages',
        'page_no, text',
        document_id=f'eq.{document_id}',
        order='page_no.asc',
    )
    if not pages:
        raise PermanentError(f'document {document_id} has no page text')

    owner = resolve_owner(db, settings, payload)
    result = extract_statement_facts(
        pages, symbol=doc.get('symbol') or 'UNKNOWN', document_id=document_id
    )

    # Replaced on every run, so a report that stops being readable leaves nothing behind.
    db.delete('year_to_date', {'document_id': f'eq.{document_id}', 'user_id': f'eq.{owner}'})

    if result.unsupported:
        # An earlier version may have stored this report under the wrong period.
        # Those facts are wrong by definition, so do not leave them to be valued.
        merge_facts(db, document_id, owner, [])
        db.delete('document_checks', {'document_id': f'eq.{document_id}', 'user_id': f'eq.{owner}'})

    if not result.facts:
        reason = result.unsupported or 'no statement rows recognised'
        db.update(
            'documents',
            {'id': f'eq.{document_id}'},
            {
                'parse_state': 'needs_review',
                'parse_error': reason,
                'updated_at': utc_now(),
            },
        )
        raise PermanentError(reason)

    if not result.period_end:
        raise PermanentError('statement period not found — facts need a period_end')

    values = {fact['line_item']: float(fact['value']) for fact in result.facts}
    checks = run_checks(values)
    apply_confidence(result.facts, checks)

    for fact in result.facts:
        fact['user_id'] = owner

    kept, reset, removed = merge_facts(db, document_id, owner, result.facts)

    if result.year_to_date:
        db.insert(
            'year_to_date',
            {
                'document_id': document_id,
                'user_id': owner,
                'company_symbol': result.facts[0]['company_symbol'],
                'period_end': result.period_end.isoformat(),
                'extractor_version': result.facts[0]['extractor_version'],
                **result.year_to_date,
            },
        )

    db.delete('document_checks', {'document_id': f'eq.{document_id}', 'user_id': f'eq.{owner}'})
    if checks:
        db.insert(
            'document_checks',
            [
                {
                    'document_id': document_id,
                    'user_id': owner,
                    'check_name': check['check_name'],
                    'status': check['status'],
                    'expected': check['expected'],
                    'actual': check['actual'],
                    'difference': check['difference'],
                    'detail': check['detail'],
                }
                for check in checks
            ],
        )

    failed = [check['check_name'] for check in checks if check['status'] == 'fail']
    note = f"failed checks: {', '.join(failed)}" if failed else None
    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {'parse_state': 'extracted', 'parse_error': note, 'updated_at': utc_now()},
    )

    # Keep the review queue honest: a re-extract invalidates the suggestions
    # computed against the previous version of these facts.
    enqueue_job(
        db,
        'review_document',
        {'documentId': document_id, 'requestedBy': payload.get('requestedBy')},
        user_id=payload.get('requestedBy'),
    )

    log.info(
        'extracted %s: %d facts, %d checks (%d failed), %d verified kept, %d re-opened',
        doc.get('symbol'),
        len(result.facts),
        len(checks),
        len(failed),
        kept,
        reset,
    )
    return {
        'documentId': document_id,
        'facts': len(result.facts),
        'verifiedKept': kept,
        'verificationReset': reset,
        'removed': removed,
        'unit': result.unit,
        'periodEnd': result.period_end.isoformat(),
        'checks': {check['check_name']: check['status'] for check in checks},
    }


# ------------------------------------------------------------ merge on write
FACT_KEY = ('statement', 'line_item', 'period_end', 'period_kind')
FACT_CONFLICT = (
    'user_id,company_symbol,period_end,period_kind,statement,line_item,source_document_id'
)


def _fact_key(row: dict[str, Any]) -> tuple[str, ...]:
    return tuple(str(row.get(column)) for column in FACT_KEY)


def merge_facts(
    db: Db, document_id: str, owner: str, facts: list[dict[str, Any]]
) -> tuple[int, int, int]:
    """Write extracted facts without erasing a human's verification.

    Re-extracting used to delete every fact for the document, which would throw
    away work done in the review screen. Instead the rows are upserted on their
    natural key: an unchanged reviewed fact keeps its flag, a verified or rejected
    fact whose value moved is re-opened for review, and facts that no longer exist are
    deleted.

    Returns (kept_verified, reset_to_review, removed).
    """
    existing = db.select(
        'facts',
        'id, statement, line_item, period_end, period_kind, value, verification',
        source_document_id=f'eq.{document_id}',
        user_id=f'eq.{owner}',
    )
    by_key = {_fact_key(row): row for row in existing}
    new_keys = {_fact_key(row) for row in facts}

    # `verification` is deliberately absent: the merge leaves the stored value
    # alone, so a verified fact survives, and a new fact takes the default.
    payload = [{key: value for key, value in row.items() if key != 'verification'} for row in facts]
    for batch in chunks(payload, 100):
        db.insert('facts', batch, on_conflict=FACT_CONFLICT, merge_duplicates=True)

    reset = 0
    reopened: set[tuple[str, ...]] = set()
    for row in facts:
        key = _fact_key(row)
        previous = by_key.get(key)
        if not previous or previous['verification'] not in ('verified', 'rejected'):
            continue
        if float(previous['value']) != float(row['value']):
            db.update(
                'facts',
                {'id': f"eq.{previous['id']}"},
                {
                    'verification': 'needs_review',
                    'verified_by': None,
                    'verified_at': None,
                    'updated_at': utc_now(),
                },
            )
            reopened.add(key)
            reset += 1

    removed = [row['id'] for key, row in by_key.items() if key not in new_keys]
    for batch in chunks(removed, 100):
        db.delete('facts', {'id': f'in.({",".join(batch)})'})

    kept = sum(
        1
        for key, row in by_key.items()
        if key in new_keys and key not in reopened and row['verification'] == 'verified'
    )
    return kept, reset, len(removed)
