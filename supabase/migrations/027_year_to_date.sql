-- This year's and last year's year-to-date figures, as one interim report prints them.
--
-- Last full year + year to date - the same months a year earlier = last 12 months.
-- Kept apart from `facts`, where a quarter's facts mean that quarter alone.

create table if not exists year_to_date (
  document_id uuid not null references documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  company_symbol text not null,
  period_end date not null,
  months int not null check (months in (3, 6, 9)),
  -- {"profit_after_tax": {"current": ..., "prior": ..., "page_no": ...}}, in rupees
  figures jsonb not null,
  extractor_version text,
  created_at timestamptz not null default now(),
  primary key (user_id, document_id)
);

create index if not exists year_to_date_symbol_idx
  on year_to_date (user_id, company_symbol, period_end desc);

alter table year_to_date enable row level security;

drop policy if exists "users manage own year to date" on year_to_date;
create policy "users manage own year to date"
  on year_to_date for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- {"Q3 2026": {"sales": ..., "profit": ..., "eps": ...}}; PKR '000 except eps
alter table company_reference
  add column if not exists quarterly jsonb not null default '{}'::jsonb;
