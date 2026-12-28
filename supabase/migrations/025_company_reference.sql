-- What PSX itself publishes about a company, used to double-check our figures.
--
-- Kept apart from `facts` on purpose: these numbers never feed a valuation. They
-- only block a stance when they disagree with it, are newer than it, or show that
-- the share count changed (a split or bonus issue).

create table if not exists company_reference (
  symbol text primary key,
  shares numeric(20, 0),
  -- {"2025": {"sales": ..., "profit": ..., "eps": ...}}; PKR '000 except eps
  annual jsonb not null default '{}'::jsonb,
  -- ["Q3 2026", "Q2 2026", ...]
  quarters jsonb not null default '[]'::jsonb,
  fetched_at timestamptz not null default now()
);

alter table company_reference enable row level security;

drop policy if exists "authenticated read company reference" on company_reference;
create policy "authenticated read company reference"
  on company_reference for select to authenticated using (true);
