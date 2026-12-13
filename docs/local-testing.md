# Testing locally

Everything below runs against a **local Supabase clone**. Nothing touches the
hosted project.

## Prerequisites

| tool | why |
|---|---|
| Node 20+ | the app (Vite 8, React 19) |
| Docker Desktop | the local Supabase stack runs in containers |
| Supabase CLI | `supabase start` / `db reset` |
| Python 3.11+ | the research worker (pdfplumber, pypdfium2) |
| tesseract *(optional)* | OCR for scanned filings — `brew install tesseract` |

## 1. Start the local stack

```bash
DO_NOT_TRACK=1 supabase start      # first run pulls images, ~2 min
```

```text
API      http://127.0.0.1:54321
Studio   http://127.0.0.1:54323
Mailpit  http://127.0.0.1:54324
DB       postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

Migrations in `supabase/migrations/` are applied automatically. To start from a
clean database:

```bash
DO_NOT_TRACK=1 supabase db reset
```

## 2. Environment files

```bash
.env.local           # app → local API + anon key
worker/.env.local    # worker → local API + service role key + API keys
```

`.env.local.remote` is the production backup and is git-ignored on purpose. Never
copy those values into `.env.local` — the app would then write to production.

## 3. Run the app

```bash
npm ci
npm run dev            # http://localhost:5173
```

Sign in, or create an account and confirm through Mailpit (`:54324`).

If you have no portfolio data locally, restore a snapshot:

```bash
pg_dump "$PROD_DB_URL" --no-owner --no-privileges -f /tmp/prod.sql
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f /tmp/prod.sql
```

## 4. What to click, and what you should see

| page | expected |
|---|---|
| `/` dashboard | portfolio value, holdings count, index chart |
| `/portfolio` | rows with a **Stance** chip (buy / hold / sell / watch, `—` when there is no valuation); the chart icon opens a drawer, the row opens the detail page |
| `/portfolio/FFC` | position card, closing-price chart with buy markers, **Research** block: fair value 302.88 with a range bar, thesis for 2025-12-31, facts grouped by statement with page numbers and `checked` / `check` badges |
| `/review` | queue of facts, claims, theses and failed checks; each with its reason |
| `/dividends` | dividend calendar and yields |

The research block is empty for most symbols — only 35 of 53 held symbols have
extracted facts, and banks and scans are the weakest.

## 5. Run the worker

```bash
cd worker
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python -m ptw status                       # jobs and parse states
```

End-to-end on one symbol:

```bash
python -m ptw discover FFC                 # register filings from PSX
python -m ptw backfill FFC --kind quarter --limit 1
python -m ptw run --concurrency 3          # download → parse → extract
python -m ptw value FFC                    # fair-value scenarios
python -m ptw thesis FFC                   # research note from those numbers
python -m ptw stance FFC                   # buy / hold / sell, with the reason
python -m ptw review --all                 # refresh the review queue
```

```text
ptw backfill SYM --limit N [--kind annual|quarter|q1..q4] [--force]
ptw run [--loop] [--concurrency N]
ptw parse|extract <document-id>
ptw review --document <id> | --symbol FFC | --all | --dividends
```

PSX serves filings at 10–20 KB/s and drops a connection at roughly 6 MB, so
annual reports above 7 MB are marked `too large for transport` and skipped by
default. Quarterlies (1–6 MB) are the practical unit.

## 6. Automated tests

```bash
npm test                 # 76 tests, frontend + netlify functions
npm run build            # tsc + vite build
npm run lint

cd worker && pytest      # 141 tests
uvx ruff check .         # worker lint
```

## 7. Troubleshooting

| symptom | cause |
|---|---|
| `/review` shows "Could not find the table 'public.facts'" | migrations 019–024 missing — `supabase db reset` applies them locally |
| a symbol shows no research | no facts extracted: run `ptw status`, then `ptw backfill` / `ptw run` |
| jobs stuck `running` | a worker died mid-job: `ptw recover --minutes 20` |
| every parse fails "unsupported Unicode escape sequence" | a NUL byte survived the text layer — fixed in #24, update your checkout |
| downloads end truncated | filing is over the 7 MB transport ceiling: `HEAD` size probe should have skipped it |
| scanned document yields nothing | install tesseract; OCR runs automatically when the binary is present |

## 8. Before promoting `v2` → `main`

```text
[ ] npm test && npm run build && npm run lint
[ ] cd worker && pytest && uvx ruff check .
[ ] walk /, /holdings, /portfolio/FFC, /review, /dividends on v2
[ ] ptw status shows no jobs stuck running
[ ] migrations for the release exist in supabase/migrations
```
