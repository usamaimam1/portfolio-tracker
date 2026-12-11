# Research worker

Downloads PSX filings and extracts page text so the extractor can turn statements
into facts.

It exists because a Netlify function cannot do this job: PSX serves documents at
roughly **10-20 KB/s per connection** and a quarterly statement is 2-9 MB, so a
single file takes anywhere from one to ten minutes. Netlify's synchronous limit
is 60 s and even a background function stops at 15 minutes. This worker has no
time limit and can run several downloads at once.

```text
ptw backfill FFC           discover filings ──▶ documents (registered)
                           ──▶ jobs: download_document
ptw run                    claim_jobs ──▶ download_document
                                            PSX ──▶ filings bucket
                                            documents.parse_state = fetched
                                            ──▶ jobs: parse_document
                                        ──▶ parse_document
                                            pdfplumber ──▶ document_pages
                                            documents.parse_state = parsed
```

## Setup

```bash
cd worker
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements-dev.txt      # add -r requirements.txt for runtime only

cp .env.example .env.local               # or point at the repo .env.local
$EDITOR .env.local                       # SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
```

`.env.local` is read from the current directory; `--env-file` overrides it. The
worker needs the **service role** key because it writes documents, jobs, storage
objects, and page text on behalf of every user.

## Commands

| Command | What it does |
|---|---|
| `python -m ptw discover FFC MEBL` | Register a company's filings from PSX as `documents` rows |
| `python -m ptw backfill FFC --limit 10` | Discover, then queue the ten newest downloads |
| `python -m ptw run` | Drain the queue once and exit |
| `python -m ptw run --loop` | Keep polling (`WORKER_POLL_SECONDS`) |
| `python -m ptw run --concurrency 5` | Run five downloads in parallel |
| `python -m ptw status` | Jobs by status, documents by parse state |
| `python -m ptw recover --minutes 20` | Requeue jobs a dead worker left `running` |
| `python -m ptw parse <document-id>` | Parse one document without the queue |

Typical first run:

```bash
python -m ptw discover FFC
python -m ptw backfill FFC --limit 4
python -m ptw run --concurrency 4
```

## Job kinds

| Kind | Payload | Handler |
|---|---|---|
| `download_document` | `{ documentId, symbol }` | fetch from PSX, upload to `filings`, mark `fetched`, queue `parse_document` |
| `parse_document` | `{ documentId, storagePath }` | pdfplumber per page, write `document_pages`, mark `parsed` or `needs_review` |

Jobs are claimed with `claim_jobs(p_limit, p_worker, p_kinds)` — migration 020
adds the kind filter so a worker never takes a stage it cannot run. Retries use
exponential backoff (60 s, 120 s, 240 s … capped at 15 min) and stop at
`max_attempts`. A permanent failure (corrupt PDF, missing row) is marked `error`
immediately rather than retried.

## Behaviour that matters

**Downloads stop on an idle gap.** PSX sends the body and then parks the chunked
connection: a client that waits for the stream to end waits forever. The worker
stops when no bytes arrive for `PSX_IDLE_TIMEOUT_S` and rejects a `%PDF-` body
without its `%%EOF` trailer, so a truncated transfer is an error instead of a
corrupt document in storage.

**Storage keys are shared with the Netlify writer.** `filing_storage_path` must
stay identical to `filingStoragePath` in `netlify/functions/_shared/filings.ts`:
`{SYMBOL}/{year}/{externalId}-{checksum10}.{ext}`. Both writers use the same
bucket, and the checksum in the key means a re-published filing lands on a new
object instead of overwriting the copy the extractor already read.

**Scanned filings are visible, not silently empty.** A PDF whose pages mostly
have no text layer is stored anyway and marked `needs_review` with an
"OCR required" note, because the pages still exist — they just need OCR later.

**Concurrency is bounded by politeness.** The throttle is per connection, so
parallel downloads help throughput, but keep `WORKER_CONCURRENCY` at 3-5: more
connections is more load on a public exchange site for no extra speed per file.

## Tests

```bash
cd worker
pytest -q
```

The tests cover the parsing rules that were learned the hard way (filing ids in
two link shapes, quarter classification, truncation detection, retry backoff,
job de-duplication) without touching the network.
