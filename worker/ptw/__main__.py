"""Command line entry point: `python -m ptw <command>`."""

from __future__ import annotations

import argparse
import dataclasses
import logging
import sys

import requests

from . import documents, memos, ocr, psx, reference, reviewer, stance, thesis, valuation, youtube
from . import jobs as jobs_mod
from .config import load_settings
from .db import Db
from .worker import DOWNLOAD_KIND, Worker


def _configure_logging(verbose: bool) -> None:
    logging.basicConfig(
        level=logging.DEBUG if verbose else logging.INFO,
        format='%(asctime)s %(levelname)-7s %(name)s: %(message)s',
        datefmt='%H:%M:%S',
    )


def cmd_discover(args: argparse.Namespace, db: Db) -> int:
    session = requests.Session()
    for symbol in args.symbols:
        symbol = symbol.strip().upper()
        try:
            result = documents.discover_documents(db, session, symbol)
        except (psx.DownloadError, ValueError) as exc:
            print(f'{symbol}: {exc}')
            continue
        print(
            f"{symbol}: {result['discovered']} filings, "
            f"{result['registered']} new, {result['already_known']} known, "
            f"{result['unlinkable']} unlinkable"
        )
    return 0


def cmd_backfill(args: argparse.Namespace, db: Db) -> int:
    session = requests.Session()
    symbol = args.symbol.strip().upper()

    result = documents.discover_documents(db, session, symbol)
    print(f"{symbol}: {result['discovered']} filings, {result['registered']} new")

    filters: dict[str, str] = {
        'source_system': 'eq.psx_financials',
        'symbol': f'eq.{symbol}',
    }
    if not args.include_parsed:
        filters['parse_state'] = 'in.(registered,failed)'
    if args.kind == 'quarter':
        filters['doc_kind'] = 'in.(q1,q2,q3,q4)'
    elif args.kind:
        filters['doc_kind'] = f'eq.{args.kind}'

    rows = db.select(
        'documents',
        'id, external_id, parse_state, parse_error',
        order='published_at.desc.nullslast',
        limit=max(args.limit * 3, args.limit),
        **filters,
    )
    if not args.force:
        rows = [
            row
            for row in rows
            if 'too large for transport' not in (row.get('parse_error') or '')
        ]
    rows = rows[: args.limit]

    queued = 0
    for row in rows:
        job_id = documents.enqueue_job(
            db, DOWNLOAD_KIND, {'documentId': row['id'], 'symbol': symbol}
        )
        if job_id:
            queued += 1
    print(f'{symbol}: queued {queued} download job(s)')
    return 0


def cmd_run(args: argparse.Namespace, db: Db) -> int:
    settings = args.settings
    if args.concurrency:
        settings = dataclasses.replace(settings, concurrency=args.concurrency)
    worker = Worker(settings)
    worker.install_signal_handlers()
    if args.loop:
        worker.run_forever()
    else:
        worker.run_until_empty()
    return 0


def cmd_status(args: argparse.Namespace, db: Db) -> int:
    counts = jobs_mod.queue_status(db)
    if not counts:
        print('no jobs')
    for status in ('queued', 'running', 'done', 'error', 'cancelled'):
        if status in counts:
            print(f'{status:>10}: {counts[status]}')

    states: dict[str, int] = {}
    for row in db.select_all('documents', 'parse_state'):
        state = str(row.get('parse_state'))
        states[state] = states.get(state, 0) + 1
    for state in sorted(states):
        print(f'{state:>10}: {states[state]} documents')
    return 0


def cmd_recover(args: argparse.Namespace, db: Db) -> int:
    count = jobs_mod.recover_stale(db, older_than_minutes=args.minutes)
    print(f'requeued {count} stale job(s)')
    return 0


def cmd_parse(args: argparse.Namespace, db: Db) -> int:
    job = {'id': 'adhoc', 'kind': 'parse_document', 'payload': {'documentId': args.document_id}}
    print(documents.handle_parse(db, args.settings, job))
    return 0


def cmd_extract(args: argparse.Namespace, db: Db) -> int:
    job = {
        'id': 'adhoc',
        'kind': 'extract_facts',
        'payload': {'documentId': args.document_id, 'requestedBy': args.user_id},
    }
    print(documents.handle_extract(db, args.settings, job))
    return 0


def cmd_youtube(args: argparse.Namespace, db: Db) -> int:
    if args.list:
        session = requests.Session()
        handle = args.handle or args.settings.youtube_handle
        channel_id = args.channel_id or youtube.resolve_channel_id(session, handle)
        videos = youtube.list_channel_videos(
            session, channel_id, api_key=args.settings.youtube_api_key, limit=args.limit
        )
        print(f'channel {channel_id}: {len(videos)} video(s)')
        for video in videos:
            print(f'  {video.video_id}  {video.published_at or "?"}  {video.title[:70]}')
        return 0

    job = {
        'id': 'adhoc',
        'kind': 'ingest_youtube',
        'payload': {
            'handle': args.handle,
            'channelId': args.channel_id,
            'limit': args.limit,
            'requestedBy': args.user_id,
        },
    }
    print(memos.handle_ingest_youtube(db, args.settings, job))
    return 0


def cmd_claims(args: argparse.Namespace, db: Db) -> int:
    job = {
        'id': 'adhoc',
        'kind': 'extract_claims',
        'payload': {'documentId': args.document_id, 'requestedBy': args.user_id},
    }
    print(memos.handle_extract_claims(db, args.settings, job))
    return 0


def cmd_transcript(args: argparse.Namespace, db: Db) -> int:
    job = {
        'id': 'adhoc',
        'kind': 'fetch_transcript',
        'payload': {
            'documentId': args.document_id,
            'videoId': args.video_id,
            'requestedBy': args.user_id,
        },
    }
    print(memos.handle_fetch_transcript(db, args.settings, job))
    return 0


def cmd_value(args: argparse.Namespace, db: Db) -> int:
    job = {
        'id': 'adhoc',
        'kind': 'value_company',
        'payload': {
            'symbol': args.symbol,
            'requestedBy': args.user_id,
            'requiredReturn': args.required_return,
            'growth': args.growth,
        },
    }
    print(valuation.handle_value(db, args.settings, job))
    return 0


def cmd_thesis(args: argparse.Namespace, db: Db) -> int:
    job = {
        'id': 'adhoc',
        'kind': 'write_thesis',
        'payload': {'symbol': args.symbol, 'requestedBy': args.user_id, 'asOf': args.as_of},
    }
    print(thesis.handle_thesis(db, args.settings, job))
    return 0


def cmd_review(args: argparse.Namespace, db: Db) -> int:
    owner = documents.resolve_owner(db, args.settings, {'requestedBy': args.user_id})
    targets: list[str] = []

    if args.document_id:
        targets = [args.document_id]
    elif args.symbol:
        symbol = args.symbol.upper()
        rows = db.select('documents', 'id', symbol=f'eq.{symbol}')
        targets = [str(row['id']) for row in rows]
        # A company's claims live on transcripts, which have no symbol of their
        # own, so pull in the documents those claims came from too.
        claim_docs = db.select(
            'claims', 'source_document_id', company_symbol=f'eq.{symbol}'
        )
        for row in claim_docs:
            if str(row['source_document_id']) not in targets:
                targets.append(str(row['source_document_id']))
        if not targets:
            print(f'no documents or claims for {symbol}')
            return 1
    elif args.all:
        # Review what actually produced facts or claims. Iterating every
        # registered filing hits PostgREST's 1000-row cap and skips most of them.
        targets = sorted(
            {
                str(row['source_document_id'])
                for table in ('facts', 'claims')
                for row in db.select_all(table, 'source_document_id')
            }
        )
        if not targets:
            print('nothing to review yet — run discover/backfill first')
            return 1

    if not targets and not args.dividends:
        print('pass --document <id>, --symbol <SYM>, --all, or --dividends')
        return 1

    for document_id in targets:
        print(reviewer.review_document(db, owner, document_id))
    if args.dividends or not targets:
        print(reviewer.review_dividends(db, owner))
    return 0


def cmd_ocr_probe(args: argparse.Namespace, db: Db) -> int:
    if not ocr.available():
        print('tesseract is not installed — brew install tesseract')
        return 1

    rows = db.select('documents', 'symbol, storage_path', id=f'eq.{args.document_id}')
    if not rows or not rows[0].get('storage_path'):
        print(f'document {args.document_id} has no stored file')
        return 1

    body = db.download_object(rows[0]['storage_path'])
    pages = [args.page] if args.page else range(1, args.pages + 1)
    for page_no in pages:
        text = ocr.ocr_page(body, int(page_no) - 1, psm=args.psm)
        print(f'--- page {page_no} ({len(text)} chars) ---')
        print(text[: args.chars])
    return 0


def cmd_stance(args: argparse.Namespace, db: Db) -> int:
    owner = documents.resolve_owner(db, args.settings, {'requestedBy': args.user_id})
    session = requests.Session()
    if args.symbol:
        symbol = args.symbol.upper()
        reference.refresh(db, session, symbol)
        results = [stance.compute_for_symbol(db, owner, symbol)]
    else:
        results = stance.compute_all(
            db, args.settings, owner, prepare=lambda name: reference.refresh(db, session, name)
        )

    for result in results:
        agreement = '' if result.confidence is None else f'{result.confidence:.0f}%'
        print(f'{result.symbol:<8} {result.stance:<6} {agreement:>4}  {result.rationale[:150]}')
    counts: dict[str, int] = {}
    for result in results:
        counts[result.stance] = counts.get(result.stance, 0) + 1
    print(' · '.join(f'{name}: {count}' for name, count in sorted(counts.items())))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog='ptw',
        description='Portfolio Tracker research worker: download PSX filings and parse them.',
    )
    parser.add_argument('--env-file', help='path to .env file (default: ./.env.local)')
    parser.add_argument('-v', '--verbose', action='store_true')
    sub = parser.add_subparsers(dest='command', required=True)

    discover = sub.add_parser('discover', help='register filings from PSX for symbols')
    discover.add_argument('symbols', nargs='+')
    discover.set_defaults(func=cmd_discover)

    backfill = sub.add_parser('backfill', help='register filings and queue downloads')
    backfill.add_argument('symbol')
    backfill.add_argument('--limit', type=int, default=10)
    backfill.add_argument('--include-parsed', action='store_true')
    backfill.add_argument('--force', action='store_true', help='retry filings marked too large')
    backfill.add_argument(
        '--kind', default=None, choices=['annual', 'quarter', 'q1', 'q2', 'q3', 'q4']
    )
    backfill.set_defaults(func=cmd_backfill)

    run = sub.add_parser('run', help='process queued jobs')
    run.add_argument('--loop', action='store_true', help='keep polling instead of draining once')
    run.add_argument('--concurrency', type=int, default=0, help='parallel downloads')
    run.set_defaults(func=cmd_run)

    status = sub.add_parser('status', help='show queue and document counts')
    status.set_defaults(func=cmd_status)

    recover = sub.add_parser('recover', help='requeue jobs stuck in running')
    recover.add_argument('--minutes', type=int, default=20)
    recover.set_defaults(func=cmd_recover)

    parse = sub.add_parser('parse', help='parse one document id')
    parse.add_argument('document_id')
    parse.set_defaults(func=cmd_parse)

    extract = sub.add_parser('extract', help='extract facts and run checks for one document')
    extract.add_argument('document_id')
    extract.add_argument('--user-id', help='owner for the extracted facts')
    extract.set_defaults(func=cmd_extract)

    channel = sub.add_parser('youtube', help='list or ingest a YouTube channel')
    channel.add_argument('--handle', default=None)
    channel.add_argument('--channel-id', default=None)
    channel.add_argument('--limit', type=int, default=15)
    channel.add_argument('--list', action='store_true', help='print videos without ingesting')
    channel.add_argument('--user-id', help='owner for the queued jobs')
    channel.set_defaults(func=cmd_youtube)

    transcript = sub.add_parser('transcript', help='fetch one video transcript by document id')
    transcript.add_argument('document_id')
    transcript.add_argument('--video-id', default=None)
    transcript.add_argument('--user-id', default=None)
    transcript.set_defaults(func=cmd_transcript)

    value = sub.add_parser('value', help='compute fair-value scenarios for a company')
    value.add_argument('symbol')
    value.add_argument('--user-id', default=None)
    value.add_argument('--required-return', type=float, default=None)
    value.add_argument('--growth', type=float, default=None)
    value.set_defaults(func=cmd_value)

    thesis = sub.add_parser('thesis', help='write the research note for a company')
    thesis.add_argument('symbol')
    thesis.add_argument('--user-id', default=None)
    thesis.add_argument('--as-of', default=None)
    thesis.set_defaults(func=cmd_thesis)

    stances = sub.add_parser('stance', help='derive buy/hold/sell for holdings')
    stances.add_argument('symbol', nargs='?', default=None)
    stances.add_argument('--user-id', default=None)
    stances.set_defaults(func=cmd_stance)

    probe = sub.add_parser('ocr-probe', help='print OCR text for a document page')
    probe.add_argument('document_id')
    probe.add_argument('--page', type=int, default=0)
    probe.add_argument('--pages', type=int, default=3)
    probe.add_argument('--psm', type=int, default=6)
    probe.add_argument('--chars', type=int, default=1200)
    probe.set_defaults(func=cmd_ocr_probe)

    review = sub.add_parser('review', help='run the deterministic review checks')
    review.add_argument('--document', dest='document_id', default=None)
    review.add_argument('--symbol', default=None)
    review.add_argument('--all', action='store_true')
    review.add_argument('--dividends', action='store_true')
    review.add_argument('--user-id', default=None)
    review.set_defaults(func=cmd_review)

    claims = sub.add_parser('claims', help='extract claims from one transcript document')
    claims.add_argument('document_id')
    claims.add_argument('--user-id', default=None)
    claims.set_defaults(func=cmd_claims)

    return parser


def _env_file_from(argv: list[str]) -> str | None:
    for index, arg in enumerate(argv):
        if arg == '--env-file' and index + 1 < len(argv):
            return argv[index + 1]
        if arg.startswith('--env-file='):
            return arg.split('=', 1)[1]
    return None


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    settings = load_settings(_env_file_from(argv))

    args = build_parser().parse_args(argv)
    args.settings = settings
    _configure_logging(args.verbose)

    db = Db(settings)
    try:
        return int(args.func(args, db) or 0)
    except KeyboardInterrupt:
        return 130
    except Exception as exc:  # noqa: BLE001 - surface a clean message, not a traceback
        logging.getLogger('ptw').error('%s', exc)
        if args.verbose:
            raise
        return 1


if __name__ == '__main__':
    sys.exit(main())
