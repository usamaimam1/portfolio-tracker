# PSX Portfolio Tracker

Track your Pakistan Stock Exchange investments against **KMI-30** and **KSE-100** benchmarks.

## Stack

- **Frontend:** React + Vite + Tailwind CSS → [Netlify](https://www.netlify.com)
- **Backend:** [Supabase](https://supabase.com) (Postgres, Auth, Edge Functions)
- **Index sync:** Netlify Function fetches live data from [PSX DPS](https://dps.psx.com.pk/indices/KMI30) (PSX blocks Supabase Edge datacenter IPs with HTTP 462)

## Setup

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com)
2. Run migrations in `supabase/migrations/` via SQL Editor or `supabase db push`
3. Enable Email auth under Authentication → Providers
4. Copy your project URL and anon key into `.env.local`
5. Under **Authentication → URL configuration**, add redirect URLs:
   - `http://localhost:5173/reset-password` (Vite)
   - `http://localhost:8888/reset-password` (Netlify Dev)
   - `https://your-site.netlify.app/reset-password` (production)
   Site URL should match your deployed origin.

### 2. Local development

```bash
cp .env.example .env.local
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
# For sync: also add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (server-only)

npm install
```

**App only** (no index / watchlist price sync):

```bash
npm run dev
```

**App + Netlify functions** (required for market sync and live watchlist prices):

```bash
npm run dev:netlify
# equivalent: npx --yes netlify-cli dev
```

No global Netlify CLI install needed — the script uses `npx`. First run may take a minute to download the CLI.

`npm run dev` proxies `/api/*` to `localhost:8888`. If that port is empty you will see `ECONNREFUSED` for `/api/sync-watchlist-prices` and `/api/sync-indexes`.

### 3. Deploy to Netlify

1. Connect this repo to Netlify
2. Build command: `npm run build` (from `netlify.toml`)
3. Publish directory: `dist`
4. Set environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_URL` (same project URL)
   - `SUPABASE_SERVICE_ROLE_KEY` (Site settings → Environment variables — **never** prefix with `VITE_`)
   - `CRON_SECRET` — for scheduled open/close sync

The sync endpoint is `POST /api/sync-indexes` (rewritten to the Netlify function). Scheduled jobs run `scheduled-sync-open` (~9:30 PKT) and `scheduled-sync-close` (~5:00 PKT) on weekdays.

### Database migrations

Run every file in `supabase/migrations/` in filename order.

### Research pipeline (optional)

Registers PSX filings, downloads them into the `filings` storage bucket, extracts
page text, turns the statements into facts that have been checked against
accounting identities, turns stock-market videos into claims with verified quotes,
and values a company with a written thesis built only from those numbers.

```bash
cd worker
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env.local      # SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY

python -m ptw discover FFC
python -m ptw backfill FFC --limit 4
python -m ptw run --concurrency 4
```

Netlify functions handle registration and single-document fetches
(`fetch-documents`, `fetch-document-background`). Bulk downloading and parsing
run in the worker: PSX serves documents at ~10-20 KB/s, so a 3 MB statement takes
about six minutes — longer than any Netlify invocation allows. See
[`worker/README.md`](worker/README.md).

## Features

- **Brokers & portfolio owners** — tag trades, filter history, holdings off-canvas summaries
- **Custom portfolio bucket** — remainder % split across your holdings outside top N (including off-index); equal or custom weights in Settings
- **Planner** — toggle to include custom bucket; select broker/owner execution context
- **CSV import** — separate purchase/sale import with broker/owner + idempotency
- **Scheduled sync** — KMI30, KSE100, KSE All Share (ALLSHR), KMI All Share at market open/close
- **Daily reports** — downloadable CSV/JSON in Reports tab; open/close snapshots after scheduled sync
- **Holdings** — expandable detail drawer with editable transaction corrections
- **KMI-30 scoreboard** — your return, after dividends and costs, against the same money in KMI-30 on the same days. Upload a KMI-30 history CSV (Date and Close columns) to use it
- **Company ranking** — companies compared on value, profitability and growth, from the PSX figures the worker stores. Untested on past data, so not a buy or sell signal
- **Compare** — actual vs preferred target weights with drift
- **MUI admin UI** — enterprise light console layout

## Pages

| Route | Description |
|-------|-------------|
| `/` | Dashboard overview |
| `/portfolio` | Holdings + detail drawer |
| `/transactions` | Manual entry + CSV import |
| `/brokers` | Broker accounts |
| `/owners` | Portfolio owners |
| `/compare` | Index comparison |
| `/planner` | SIP planner with custom bucket toggle |
| `/settings` | Top N + custom bucket rules |
| `/indexes` | Sync PSX data |
| `/reports` | Downloadable reports + snapshot history |
| `/review` | Accept or reject extracted facts, video claims and draft theses |
