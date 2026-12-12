-- Accounting-identity checks run over extracted facts.
--
-- A fact is only worth showing once its statement ties out, so the extractor
-- records what it verified (`pass`), what did not tie (`fail`), and what it
-- could not test because a line item was missing (`skipped`). The review UI
-- reads this table instead of recomputing arithmetic in the browser.

create table if not exists document_checks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  check_name text not null,
  status text not null check (status in ('pass', 'fail', 'skipped')),
  expected numeric(20, 4),
  actual numeric(20, 4),
  difference numeric(20, 4),
  detail text,
  created_at timestamptz not null default now(),
  unique (document_id, user_id, check_name)
);

create index if not exists document_checks_document_idx on document_checks (document_id);
create index if not exists document_checks_failed_idx on document_checks (document_id) where status = 'fail';

alter table document_checks enable row level security;

drop policy if exists "users read own document checks" on document_checks;
create policy "users read own document checks"
  on document_checks for select to authenticated
  using (auth.uid() = user_id);

-- Personal deployments run one account, and background jobs have no user in
-- their payload. This resolves "the owner" without handing the service role a
-- table it has to guess from.
create or replace function single_owner_user_id()
returns uuid
language sql
security definer
set search_path = public
as $$
  select id from auth.users order by created_at limit 1
$$;

revoke all on function single_owner_user_id() from public;
grant execute on function single_owner_user_id() to service_role;
