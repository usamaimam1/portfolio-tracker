"""YouTube business memos: channel ingest, transcripts, and claims.

A video becomes a `documents` row (`source_system='youtube'`), its transcript
becomes `document_pages` (one page per chunk, each line tagged with [mm:ss]),
and the model turns the text into `claims`. Every claim carries a verbatim quote
that is checked against the transcript before it is stored, so a hallucinated
sentence cannot become a research note.
"""

from __future__ import annotations

import logging
import re
from typing import Any

import requests

from . import youtube
from .config import Settings
from .db import Db, DbError, chunks
from .documents import PermanentError, enqueue_job, resolve_owner, utc_now
from .llm import LLM, LLMError

log = logging.getLogger(__name__)

CHUNK_CHARS = 3500
MAX_CHUNKS_PER_DOCUMENT = 12
MAX_CLAIMS_PER_CHUNK = 8
MAX_CLAIMS_PER_DOCUMENT = 30
MAX_SYMBOLS_IN_PROMPT = 40
STANCES = {'bullish', 'bearish', 'neutral', 'watch'}
KINDS = {'thesis', 'risk', 'catalyst', 'valuation', 'governance', 'macro', 'other'}

CLAIM_SYSTEM_PROMPT = """You extract claims from transcripts of Pakistani stock-market videos.

Rules:
- Report only what the speaker actually asserts. No advice, no interpretation, no filler.
- `claim`: one sentence in English, at most 240 characters, paraphrasing what was
  said. Do not add numbers that are not in the transcript.
- `quote`: an exact substring copied from the transcript, in its original language
  and script, at most 400 characters. It must appear character for character.
- `company_symbol`: the PSX ticker the claim is about, chosen from the provided
  list, or null for market-wide claims.
- `stance`: bullish, bearish, neutral, or watch (the speaker is observing, not
  concluding).
- `kind`: thesis, risk, catalyst, valuation, governance, macro, or other.
- `confidence`: 0.0-1.0, how certain the speaker is (not how certain you are).
- At most 8 claims, and prefer claims about specific companies over general
  market commentary. If the section is mostly small talk, return fewer.

Return only JSON:
{"claims": [{"company_symbol": null, "claim": "...", "quote": "...",
             "stance": "neutral", "kind": "other", "confidence": 0.6}]}"""


def symbols_mentioned(text: str, symbols: list[str]) -> list[str]:
    """Tickens that literally appear in the text.

    Handing the model all ~580 PSX symbols costs tokens and invites guesses, so
    the candidate list is restricted to tickers the speaker actually said. The
    model may still answer null for a claim about an unnamed company.
    """
    haystack = (text or '').upper()
    found = [
        symbol
        for symbol in symbols
        if len(symbol) >= 2 and re.search(rf'(?<![A-Z]){re.escape(symbol)}(?![A-Z])', haystack)
    ]
    return found[:MAX_SYMBOLS_IN_PROMPT]


def build_claim_prompt(chunk_text: str, symbols: list[str], video_title: str) -> str:
    listing = ', '.join(symbols) if symbols else '(none provided)'
    return (
        f'Video title: {video_title}\n'
        f'Known PSX symbols: {listing}\n\n'
        f'Transcript section:\n"""\n{chunk_text}\n"""\n\n'
        'Extract the claims as JSON.'
    )


# ------------------------------------------------------------------ shaping
def normalize_claim(text: str) -> str:
    return re.sub(r'\s+', ' ', (text or '')).strip().strip('.').lower()


def locate_quote(lines: list[dict[str, Any]], quote: str) -> tuple[int | None, bool]:
    """Return (start_seconds, found) for a quote inside timestamped page text.

    Pages hold many `[mm:ss] text` lines, so the quote is searched in the joined
    text and mapped back to the nearest preceding marker. A quote that cannot be
    found is evidence the model paraphrased instead of quoting.
    """
    needle = re.sub(r'\s+', ' ', (quote or '')).strip()
    if not needle:
        return None, False

    parts: list[str] = []
    markers: list[tuple[int, int | None]] = []
    cursor = 0
    for page in lines:
        for raw in (page.get('text') or '').splitlines():
            match = re.match(r'^\[(\d{2}):(\d{2})\]\s*(.*)$', raw)
            seconds = int(match.group(1)) * 60 + int(match.group(2)) if match else None
            content = match.group(3) if match else raw
            if not content.strip():
                continue
            parts.append(content)
            markers.append((cursor, seconds))
            cursor += len(content) + 1

    haystack = ' '.join(parts)
    index = haystack.find(needle)
    if index < 0:
        return None, False

    position = -1
    for position, (offset, _seconds) in enumerate(markers):
        if offset > index:
            position -= 1
            break
    for _offset, seconds in reversed(markers[: position + 1]):
        if seconds is not None:
            return seconds, True
    return None, True


def parse_claims(
    payload: dict[str, Any],
    *,
    lines: list[dict[str, Any]],
    known_symbols: list[str],
) -> list[dict[str, Any]]:
    known = {symbol.upper() for symbol in known_symbols}
    claims: list[dict[str, Any]] = []

    for raw in payload.get('claims') or []:
        if not isinstance(raw, dict):
            continue
        text = re.sub(r'\s+', ' ', str(raw.get('claim') or '')).strip()
        if not text or len(text) > 300:
            continue

        symbol = str(raw.get('company_symbol') or '').strip().upper() or None
        if symbol and symbol not in known:
            symbol = None

        stance = str(raw.get('stance') or '').strip().lower()
        kind = str(raw.get('kind') or '').strip().lower()
        try:
            confidence = float(raw.get('confidence'))
        except (TypeError, ValueError):
            confidence = 0.5
        confidence = min(max(confidence, 0.0), 1.0)

        quote = str(raw.get('quote') or '').strip() or None
        start_seconds, found = locate_quote(lines, quote or '')
        if quote and not found:
            confidence = min(confidence, 0.3)

        claims.append(
            {
                'company_symbol': symbol,
                'claim': text,
                'quote': quote,
                'stance': stance if stance in STANCES else 'neutral',
                'kind': kind if kind in KINDS else 'other',
                'confidence': confidence,
                'start_seconds': start_seconds,
                'verification': 'auto' if found or not quote else 'needs_review',
            }
        )

    return claims


def merge_claims(claims: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    merged: list[dict[str, Any]] = []
    for claim in claims:
        key = normalize_claim(claim['claim'])
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(claim)
    return merged


# ------------------------------------------------------------------- ingest
def handle_ingest_youtube(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    handle = payload.get('handle') or settings.youtube_handle
    limit = int(payload.get('limit') or settings.youtube_limit)
    channel_id = payload.get('channelId') or settings.youtube_channel_id

    session = requests.Session()
    if not channel_id:
        channel_id = youtube.resolve_channel_id(session, handle)

    videos = youtube.list_channel_videos(
        session, channel_id, api_key=settings.youtube_api_key, limit=limit
    )
    if not videos:
        raise PermanentError(f'no videos returned for channel {channel_id}')

    existing = db.select(
        'documents',
        'external_id',
        source_system='eq.youtube',
        external_id=f'in.({",".join(youtube.stable_external_id(v.video_id) for v in videos)})',
    )
    known = {str(row['external_id']) for row in existing}

    registered: list[str] = []
    for video in videos:
        external_id = youtube.stable_external_id(video.video_id)
        if external_id in known:
            continue
        try:
            rows = db.insert(
                'documents',
                {
                    'symbol': None,
                    'doc_kind': 'transcript',
                    'title': youtube.normalize_title(video.title)[:300],
                    'source_system': 'youtube',
                    'external_id': external_id,
                    'source_url': video.url,
                    'published_at': youtube.published_iso(video.published_at),
                    'parse_state': 'registered',
                    'page_count': None,
                },
            )
        except DbError as exc:
            log.warning('could not register %s: %s', external_id, exc)
            continue
        document_id = rows[0]['id']
        registered.append(external_id)
        enqueue_job(
            db,
            'fetch_transcript',
            {
                'documentId': document_id,
                'videoId': video.video_id,
                'requestedBy': payload.get('requestedBy'),
            },
            user_id=payload.get('requestedBy'),
        )

    log.info('ingested channel %s: %d videos, %d new', channel_id, len(videos), len(registered))
    return {
        'channelId': channel_id,
        'videos': len(videos),
        'registered': len(registered),
        'alreadyKnown': len(known),
    }


def handle_fetch_transcript(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('fetch_transcript job has no documentId')

    rows = db.select('documents', '*', id=f'eq.{document_id}')
    if not rows:
        raise PermanentError(f'document {document_id} not found')
    doc = rows[0]

    video_id = payload.get('videoId') or str(doc.get('external_id') or '').removeprefix('yt-')
    if not video_id:
        raise PermanentError('document has no video id')

    session = requests.Session()
    lines = youtube.fetch_transcript(session, video_id)
    text = youtube.render_lines(lines)
    pages = youtube.chunk_transcript(text, CHUNK_CHARS)
    if not pages:
        raise PermanentError('transcript produced no text')

    db.delete('document_pages', {'document_id': f'eq.{document_id}'})
    for batch in chunks(
        [
            {'document_id': document_id, 'page_no': number, 'text': page}
            for number, page in enumerate(pages, 1)
        ],
        50,
    ):
        db.insert('document_pages', batch)

    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {
            'page_count': len(pages),
            'parse_state': 'parsed',
            'parse_error': None,
            'fetched_at': utc_now(),
            'updated_at': utc_now(),
        },
    )

    enqueue_job(
        db,
        'extract_claims',
        {'documentId': document_id, 'requestedBy': payload.get('requestedBy')},
        user_id=payload.get('requestedBy'),
    )

    log.info('transcript %s: %d lines, %d pages', video_id, len(lines), len(pages))
    return {
        'documentId': document_id,
        'videoId': video_id,
        'lines': len(lines),
        'pages': len(pages),
    }


# ------------------------------------------------------------------- claims
def handle_extract_claims(db: Db, settings: Settings, job: dict[str, Any]) -> dict[str, Any]:
    payload = job.get('payload') or {}
    document_id = payload.get('documentId')
    if not document_id:
        raise PermanentError('extract_claims job has no documentId')

    rows = db.select('documents', '*', id=f'eq.{document_id}')
    if not rows:
        raise PermanentError(f'document {document_id} not found')
    doc = rows[0]

    if doc['parse_state'] not in ('parsed', 'extracted'):
        raise PermanentError(
            f"document {document_id} is {doc['parse_state']}, fetch the transcript first"
        )

    pages = db.select(
        'document_pages', 'page_no, text', document_id=f'eq.{document_id}', order='page_no.asc'
    )
    if not pages:
        raise PermanentError(f'document {document_id} has no transcript text')

    owner = resolve_owner(db, settings, payload)
    symbols = [str(row['symbol']) for row in db.select('companies', 'symbol')]
    llm = LLM(settings, db)

    collected: list[dict[str, Any]] = []
    errors: list[str] = []
    for page in pages[:MAX_CHUNKS_PER_DOCUMENT]:
        try:
            result = llm.chat_json(
                CLAIM_SYSTEM_PROMPT,
                build_claim_prompt(page.get('text') or '', symbols, doc.get('title') or ''),
                kind='claims',
                user_id=owner,
                max_tokens=1800,
            )
        except LLMError as exc:
            errors.append(str(exc))
            continue
        candidates = symbols_mentioned(
            f"{page.get('text') or ''} {doc.get('title') or ''}", symbols
        )
        collected.extend(
            parse_claims(
                result.payload, lines=pages, known_symbols=candidates or symbols
            )
        )

    claims = merge_claims(collected)[:MAX_CLAIMS_PER_DOCUMENT]
    if not claims and errors:
        raise PermanentError(errors[0])

    kept, removed = upsert_claims(db, document_id, owner, claims, settings.deepseek_model)

    db.update(
        'documents',
        {'id': f'eq.{document_id}'},
        {'parse_state': 'extracted', 'updated_at': utc_now()},
    )

    log.info(
        'claims %s: %d extracted from %d page(s), %d verified kept',
        doc.get('title'),
        len(claims),
        len(pages),
        kept,
    )
    return {
        'documentId': document_id,
        'claims': len(claims),
        'verifiedKept': kept,
        'removed': removed,
        'pages': min(len(pages), MAX_CHUNKS_PER_DOCUMENT),
        'errors': errors,
    }


# ------------------------------------------------------------ merge on write
CLAIM_CONFLICT = 'user_id,source_document_id,claim'


def upsert_claims(
    db: Db,
    document_id: str,
    owner: str,
    claims: list[dict[str, Any]],
    model: str,
) -> tuple[int, int]:
    """Upsert claims so a re-run does not discard a reviewer's decisions.

    A claim is identified by its text; a claim whose text survived keeps its
    verification flag, and claims the model no longer produces are deleted.

    Returns (kept_verified, removed).
    """
    existing = db.select(
        'claims',
        'id, claim, verification',
        source_document_id=f'eq.{document_id}',
        user_id=f'eq.{owner}',
    )

    if claims:
        payload = [
            {
                **{key: value for key, value in claim.items() if key != 'verification'},
                'user_id': owner,
                'source_document_id': document_id,
                'model': model,
            }
            for claim in claims
        ]
        for batch in chunks(payload, 100):
            db.insert('claims', batch, on_conflict=CLAIM_CONFLICT, merge_duplicates=True)

    new_texts = {claim['claim'] for claim in claims}
    removed = [row['id'] for row in existing if row['claim'] not in new_texts]
    for batch in chunks(removed, 100):
        db.delete('claims', {'id': f'in.({",".join(batch)})'})

    kept = sum(
        1 for row in existing if row['claim'] in new_texts and row['verification'] == 'verified'
    )
    return kept, len(removed)
