-- Valuation scenarios and the written thesis for one company.
--
-- `valuations` holds only numbers Python computed: every assumption and every
-- fact id that fed a scenario is in `inputs`, so a reader can rebuild the range
-- by hand. `company_theses` holds prose the model wrote from those numbers, with
-- `validation` recording whether it invented any figure.

create table if not exists valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_symbol text not null references companies(symbol) on delete cascade,
  as_of date not null,
  method text not null check (
    method in ('earnings_power', 'ddm', 'book_value', 'composite')
  ),
  fair_low numeric(20, 4),
  fair_base numeric(20, 4),
  fair_high numeric(20, 4),
  currency text not null default 'PKR',
  inputs jsonb not null default '{}'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  unique (user_id, company_symbol, as_of, method)
);

create index if not exists valuations_company_idx on valuations (user_id, company_symbol, as_of desc);

alter table valuations enable row level security;

drop policy if exists "users manage own valuations" on valuations;
create policy "users manage own valuations"
  on valuations for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists company_theses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_symbol text not null references companies(symbol) on delete cascade,
  as_of date not null,
  markdown text not null,
  summary text,
  model text,
  cited_fact_ids uuid[] not null default '{}',
  inputs jsonb not null default '{}'::jsonb,
  validation jsonb not null default '{}'::jsonb,
  status text not null default 'auto' check (status in ('auto', 'needs_review', 'verified')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, company_symbol, as_of)
);

create index if not exists company_theses_company_idx
  on company_theses (user_id, company_symbol, as_of desc);

alter table company_theses enable row level security;

drop policy if exists "users manage own theses" on company_theses;
create policy "users manage own theses"
  on company_theses for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
