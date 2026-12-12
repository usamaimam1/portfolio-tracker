-- Research layer: market documents, extracted facts, and the background job
-- queue that feeds the Python parser.
--
-- Self-contained and additive. Nothing here depends on the AI/RAG tables from
-- migration 018, and no existing table is altered.

-- ---------------------------------------------------------------- companies
create table if not exists companies (
  symbol text primary key,
  name text,
  sector text,
  fiscal_year_end text,
  website text,
  psx_listed boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table companies enable row level security;

drop policy if exists "authenticated read companies" on companies;
create policy "authenticated read companies"
  on companies for select to authenticated using (true);

-- ---------------------------------------------------------------- documents
-- Source filings and transcripts. Global market data: written by the service
-- role, readable by any signed-in user.
create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  symbol text references companies(symbol) on delete set null,
  doc_kind text not null check (
    doc_kind in ('annual', 'q1', 'q2', 'q3', 'q4', 'announcement', 'transcript', 'note', 'other')
  ),
  title text,
  source_system text not null check (
    source_system in ('psx_financials', 'dps', 'company_ir', 'youtube', 'manual')
  ),
  external_id text,
  source_url text,
  storage_path text,
  checksum text,
  period_end date,
  fiscal_year int,
  quarter int check (quarter is null or quarter between 1 and 4),
  consolidated boolean,
  published_at timestamptz,
  page_count int,
  parse_state text not null default 'registered' check (
    parse_state in ('registered', 'fetched', 'parsed', 'extracted', 'needs_review', 'verified', 'failed')
  ),
  parse_error text,
  fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists documents_source_external_uidx
  on documents (source_system, external_id)
  where external_id is not null;

create index if not exists documents_symbol_period_idx
  on documents (symbol, period_end desc nulls last);

create index if not exists documents_review_queue_idx
  on documents (parse_state)
  where parse_state <> 'verified';

alter table documents enable row level security;

drop policy if exists "authenticated read documents" on documents;
create policy "authenticated read documents"
  on documents for select to authenticated using (true);

-- ---------------------------------------------------------------- pages
create table if not exists document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id) on delete cascade,
  page_no int not null check (page_no > 0),
  text text,
  is_scanned boolean not null default false,
  has_tables boolean not null default false,
  created_at timestamptz not null default now(),
  unique (document_id, page_no)
);

create index if not exists document_pages_document_idx on document_pages (document_id);

alter table document_pages enable row level security;

drop policy if exists "authenticated read document pages" on document_pages;
create policy "authenticated read document pages"
  on document_pages for select to authenticated using (true);

-- ---------------------------------------------------------------- facts
-- Normalised line items extracted from a document, with page-level provenance.
create table if not exists facts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_symbol text not null,
  period_end date not null,
  period_kind text not null check (period_kind in ('Q', 'A', 'TTM')),
  fiscal_year int,
  quarter int check (quarter is null or quarter between 1 and 4),
  statement text not null check (statement in ('IS', 'BS', 'CF', 'NOTE')),
  line_item text not null,
  value numeric(20, 4) not null,
  unit text not null default 'PKR' check (unit in ('PKR', 'PKR_000', 'PKR_M')),
  source_document_id uuid not null references documents(id) on delete cascade,
  page_no int,
  label_raw text,
  confidence numeric(5, 4),
  is_restated boolean not null default false,
  verification text not null default 'auto' check (
    verification in ('auto', 'needs_review', 'verified', 'rejected', 'superseded')
  ),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  extractor_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (
    user_id,
    company_symbol,
    period_end,
    period_kind,
    statement,
    line_item,
    source_document_id
  )
);

create index if not exists facts_company_period_idx
  on facts (user_id, company_symbol, period_end desc, statement);

create index if not exists facts_document_idx on facts (source_document_id);

create index if not exists facts_unverified_idx
  on facts (user_id, verification)
  where verification <> 'verified';

alter table facts enable row level security;

drop policy if exists "users manage own facts" on facts;
create policy "users manage own facts"
  on facts for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- fact history
create table if not exists fact_history (
  id uuid primary key default gen_random_uuid(),
  fact_id uuid not null references facts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (
    action in ('inserted', 'verified', 'rejected', 'corrected', 'superseded')
  ),
  before jsonb,
  after jsonb,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);

create index if not exists fact_history_fact_idx on fact_history (fact_id, changed_at desc);

alter table fact_history enable row level security;

drop policy if exists "users manage own fact history" on fact_history;
create policy "users manage own fact history"
  on fact_history for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- jobs
create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'done', 'error', 'cancelled')
  ),
  attempts int not null default 0,
  max_attempts int not null default 3,
  run_after timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists jobs_queue_idx
  on jobs (run_after)
  where status = 'queued';

create index if not exists jobs_user_idx on jobs (user_id, created_at desc);

alter table jobs enable row level security;

drop policy if exists "authenticated read jobs" on jobs;
create policy "authenticated read jobs"
  on jobs for select to authenticated using (true);

drop policy if exists "users enqueue own jobs" on jobs;
create policy "users enqueue own jobs"
  on jobs for insert to authenticated with check (auth.uid() = user_id);

-- Atomically claim queued work. Called by the worker with the service role.
create or replace function claim_jobs(p_limit int default 1, p_worker text default 'worker')
returns setof jobs
language sql
as $$
  with picked as (
    select id
    from jobs
    where status = 'queued'
      and run_after <= now()
    order by run_after
    limit greatest(coalesce(p_limit, 1), 1)
    for update skip locked
  )
  update jobs j
     set status = 'running',
         attempts = j.attempts + 1,
         locked_by = p_worker,
         locked_at = now(),
         updated_at = now()
    from picked
   where j.id = picked.id
  returning j.*;
$$;

revoke all on function claim_jobs(int, text) from public;
grant execute on function claim_jobs(int, text) to service_role;

-- ---------------------------------------------------------------- llm usage
create table if not exists llm_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  provider text not null,
  model text not null,
  kind text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists llm_usage_user_month_idx on llm_usage (user_id, created_at desc);

alter table llm_usage enable row level security;

drop policy if exists "authenticated read llm usage" on llm_usage;
create policy "authenticated read llm usage"
  on llm_usage for select to authenticated using (true);

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('filings', 'filings', false, 26214400, array['application/pdf', 'text/html', 'text/plain'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "authenticated read filing objects" on storage.objects;
create policy "authenticated read filing objects"
  on storage.objects for select to authenticated
  using (bucket_id = 'filings');

-- ---------------------------------------------------------------- seed
insert into companies (symbol, name)
select distinct on (symbol) symbol, name
from stock_prices
where symbol is not null
  and symbol <> ''
order by symbol, updated_at desc
on conflict (symbol) do nothing;
