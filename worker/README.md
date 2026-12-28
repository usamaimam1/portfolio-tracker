# Research worker

Downloads PSX filings, extracts page text, turns the statements into facts that
have been checked against accounting identities, and turns stock-market videos
into claims with quotes you can jump to.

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
                                            ──▶ jobs: extract_facts
                                        ──▶ extract_facts
                                            statement rows ──▶ facts
                                            identities ──▶ document_checks
                                            documents.parse_state = extracted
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
| `python -m ptw extract <document-id> [--user-id …]` | Extract facts and run checks without the queue |
| `python -m ptw youtube --list` | Print the channel's recent videos |
| `python -m ptw youtube --limit 4` | Register videos and queue transcript fetching |
| `python -m ptw transcript <document-id>` | Fetch one transcript without the queue |
| `python -m ptw claims <document-id>` | Extract claims from one transcript |
| `python -m ptw value FFC` | Compute fair-value scenarios from the last 12 months, or the latest full year |
| `python -m ptw thesis FFC` | Write the research note from those numbers |
| `python -m ptw stance FFC` | Derive a buy/hold/sell stance from the valuation and price |
| `python -m ptw stance` | Recompute the stance for every symbol with facts |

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
| `parse_document` | `{ documentId, storagePath }` | pdfplumber per page, write `document_pages`, mark `parsed` or `needs_review`, queue extraction |
| `extract_facts` | `{ documentId, requestedBy }` | read statement rows, write `facts` and `document_checks`, mark `extracted` |
| `ingest_youtube` | `{ handle?, channelId?, limit? }` | list the channel, register each video as a transcript document, queue fetching |
| `fetch_transcript` | `{ documentId, videoId }` | pull captions, write timestamped pages, queue claim extraction |
| `extract_claims` | `{ documentId, requestedBy }` | DeepSeek over each page, verify quotes, write `claims` |
| `value_company` | `{ symbol, asOf?, requiredReturn?, … }` | deterministic fair-value scenarios into `valuations` |
| `write_thesis` | `{ symbol, asOf? }` | DeepSeek prose over the numbers, validated, into `company_theses` |

Jobs are claimed with `claim_jobs(p_limit, p_worker, p_kinds)` — migration 020
adds the kind filter so a worker never takes a stage it cannot run. Retries use
exponential backoff (60 s, 120 s, 240 s … capped at 15 min) and stop at
`max_attempts`. A permanent failure (corrupt PDF, missing row) is marked `error`
immediately rather than retried.

## Extraction

`extract_facts` is deterministic — no model touches a number. It finds the pages
carrying a statement heading (`Statement of …`, `Condensed Interim Statement of
…`), reads the right-hand numeric columns of each line, maps the label onto a
canonical line item, and records the page it came from. Every fact keeps
`page_no`, `label_raw`, `unit`, and `extractor_version` so a reviewer can check it
against the PDF.

Two facts per line are read: the current period and the comparative. Figures in
parentheses are negative, a dash is nil, and the small integer before the numbers
is the note reference, not a third column.

Then the arithmetic is checked (`document_checks`):

| check | identity |
|---|---|
| `gross_profit_identity` | revenue − cost of sales = gross profit |
| `operating_profit_identity` | gross profit − costs + other income = profit before tax and final tax |
| `final_tax_identity` | profit before tax and final tax − final taxes = profit before tax |
| `net_profit_identity` | profit before tax − taxation = profit for the year |
| `balance_sheet_identity` | total assets = total equity and liabilities |
| `equity_composition` | share capital + reserves = total equity and liabilities − total liabilities |

A fact used by a passing check gets confidence 0.9; a fact in a failing check
drops to 0.2 and is marked `needs_review`, which is what the review screen will
sort on. A check whose line items are missing is recorded as `skipped` rather
than passing silently.

Known limits, by design:

- A six- or nine-month report prints the quarter and the year to date side by side.
  Only the latest quarter's profit statement is read, and only when the column
  headings and the figures agree on which columns are the quarter (the year to date
  must be the larger). Otherwise the document is refused (`needs_review`) and any
  facts an earlier version stored for it are removed. Statements printed side by
  side on one page are refused this way. Interim reports that do not say how many
  months they cover are refused too.
- The PDF text sometimes splits a number (`2 80,824,279`). It is joined when there
  is only one way to read it; otherwise that line is left out.
- Each statement is read from its first pages only. A line missing there stays
  missing: it is not filled in from the notes or the group's accounts.
- Quarterly reports are read from the same rules as annuals, including FFC's
  `CONDENSED INTERIM` headings and `(Rupees '000)` unit line.
- A layout with no recognisable statement headings yields no facts, and the
  document is marked `needs_review` with the reason.

## YouTube memos and claims

A video becomes a `documents` row (`source_system='youtube'`, `doc_kind='transcript'`),
its captions become `document_pages` (one page per ~3,500 characters, every line
prefixed with `[mm:ss]`), and the model turns the text into `claims`.

**Why the Android client.** The watch page hands the browser caption URLs that
now return empty bodies. The Android InnerTube player still returns tracks whose
`baseUrl` serves `timedtext` XML, so that is what this worker asks. The channel
speaks Urdu, so the available track is usually the auto-generated Hindi one; the
prompt asks for English claims with quotes left verbatim in the original script.

**Quotes are verified, not trusted.** After the model answers, each `quote` is
located in the transcript text. A quote that cannot be found means the model
paraphrased, so the claim drops to 0.3 confidence and `needs_review` — the same
queue the review screen reads. The match also yields `start_seconds`, so a
reviewer can jump to the moment in the video.

**Symbols are constrained twice.** Only the tickers that literally appear in that
page of the transcript are offered to the model (all ~580 PSX symbols would cost
tokens and invite guesses), and an answer that is not in that list is stored as
`null` rather than a made-up company.

Cost, measured on five videos: ~$0.013 per video, 25 calls, $0.053 total. Usage
lands in `llm_usage` so the monthly budget is visible.

## Valuation and thesis

`value_company` is arithmetic on facts that already passed the accounting checks.
Facts a reviewer rejected are left out, all facts come from one filing, and each
is converted to rupees using its own unit. Two methods:

| method | formula | when it is used |
|---|---|---|
| `earnings_power` | EPS × (1 − g ÷ ROE) × (1 + g) ÷ (r − g) | always; growth has to be paid for out of profit |
| `ddm` | the same, with the dividend in place of EPS when it is lower | only when at least half of earnings is paid out |

Equity is taken from the balance sheet beside the profit statement, and only when it and
the liabilities add up to the balance sheet total; many filers print it without a label.
Growth above the return on equity is treated as no growth, because the company could
not fund it. A company with a loss or without positive equity is not valued.

Nobody knows the right return (`r`) or growth (`g`), so each method is valued for
every combination of low, middle and high: 17% ± 2 points and 6% ± 3 points. The
return is the 10-year government bond yield (about 13% in December 2026) plus 4
points; revisit it when yields move. Set the middles with `VALUATION_REQUIRED_RETURN`
and `VALUATION_GROWTH`, or per run. Every row stores its cases, the assumptions, the
share count and **the ids of the facts it used** in `inputs`.

- **The base is the last 12 months** when an interim report later than the latest full
  year is stored: full year + this year to date − the same months of last year. Both
  year-to-date figures come from that one interim report (`year_to_date`), which must
  start where the full year ended. Otherwise the latest full year is the base. A single
  quarter is never valued on its own.
- Earnings per share use the share count implied by the newer report, so a split, bonus
  or new issue does not distort them. Equity comes from the newer report when it can be
  proven there. Dividends count only when both periods' payments were read.
- **The composite is the middle of all cases**, with the top and bottom tenth left
  out of its range.

The share count is derived, and the derivation is self-checking: `share capital ÷
face value` is used only when it reproduces the statement's own EPS to within 2%;
otherwise the share count is backed out of `profit ÷ EPS`, so a wrong face value
cannot distort every per-share figure. Which path was taken is stored as
`shares_source`.

`ptw stance` counts how many cases put fair value more than 10% above or below the
price. At least 80% above is `buy`, at least 80% below is `sell`, and a middle value
within 10% of the price is `hold`. Confidence is the share of cases that agree; it
measures how much the assumptions matter, not the chance of making money.

Anything else is `watch`, with the reason. That includes a failed accounting check, a
price more than 7 days old, and any disagreement with the PSX company page
(`company_reference`, refreshed when older than 7 days): a share count more than 5%
apart (a split or bonus), revenue, profit or EPS more than 2% apart, a newer full
year, or two newer quarters. For the last 12 months, the full year and the year to date
(against the sum of PSX's quarters) are each checked; last year's part of the
calculation has no second source. Those figures only block a stance, never feed one. A
calculated stance is stored with `model = 'rules'`, and the app's AI cross-check
never overwrites it; its opinion is kept as a note.

`write_thesis` asks the model for prose over that JSON — facts, checks, valuation
rows, and the best claims — and then **re-reads every number it wrote**. Any figure
that is not a formatted variant of an input number (sign ignored, so a cost may be
quoted as a magnitude) is listed in `validation.unknown_numbers` and the thesis is
stored as `needs_review`. The prompt also forbids implied arithmetic: it may state
revenue and cost, but not a margin it computed itself.

## Review checks

`ptw review` runs rule-based checks over what the extractor produced and stores
one suggestion per item in `review_suggestions`. No model is involved: every
rule is arithmetic or a string comparison against the source the item claims to
come from, so a verdict can be explained and re-run for free.

| item | rule | catches |
|---|---|---|
| fact | `value_on_page` | a number attributed to a page that does not print it |
| fact | `unit_matches_page` | PKR stored for a page printed in `Rs ‘000` or `Rs M` |
| fact | `cross_document_conflict` | two filings disagree on the same period and line item |
| fact | `covered_by_identity` | an item no accounting identity constrains (info only) |
| claim | `quote_located` | the quote was never found in the transcript |
| claim | `ticker_mentioned` | a claim attributed to a ticker the transcript never names |
| claim | `ticker_unverifiable` | non-Latin transcript, so the ticker cannot be checked (info) |
| claim | `duplicate_claim` | near-identical wording to an earlier claim |
| thesis | `numbers_from_input` | the note quotes a number that was not in its input |
| dividend | gross/net, dates, unknown symbol, missing event id | bookkeeping errors |

```bash
python -m ptw review --symbol FFC     # FFC's documents plus the transcripts its claims came from
python -m ptw review --all            # every document
python -m ptw review --dividends      # the dividend ledger
```

A verdict never accepts anything. `suspect` only moves an item to the top of the
queue and says why; a human still signs off.

Extraction queues its own review: `extract_facts` ends by enqueuing
`review_document` for the same document, so suggestions are never left describing
a previous version of the facts.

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

**Re-extraction never erases a review.** Facts and claims are upserted on their
natural key instead of deleted and re-inserted: an unchanged verified fact keeps
its flag and its verifier, a verified fact whose value moved goes back to
`needs_review` (nothing stays "verified" after the number changes), and rows the
extractor no longer produces are removed. A verified thesis that would be
replaced is written as `needs_review` rather than changing under the reader.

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

The tests cover the rules that were learned the hard way: filing ids in two link
shapes, quarter classification, truncation detection, retry backoff, job
de-duplication, and the extraction/checking rules against the real page text of
the FFC annual and Q1 2026 statements (`tests/statement_fixtures.py`). No test
touches the network.
