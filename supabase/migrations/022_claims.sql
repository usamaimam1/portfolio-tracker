-- Claims pulled from video transcripts (and later other prose sources).
--
-- A claim is a sentence the speaker asserted, tied to a verbatim quote so a
-- reviewer can hear it again: `start_seconds` is derived by locating the quote
-- in the transcript, and `verification` records whether that lookup succeeded.

create table if not exists claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_document_id uuid not null references documents(id) on delete cascade,
  company_symbol text references companies(symbol) on delete set null,
  claim text not null,
  quote text,
  stance text not null default 'neutral' check (
    stance in ('bullish', 'bearish', 'neutral', 'watch')
  ),
  kind text not null default 'other' check (
    kind in ('thesis', 'risk', 'catalyst', 'valuation', 'governance', 'macro', 'other')
  ),
  confidence numeric(5, 4),
  start_seconds int check (start_seconds is null or start_seconds >= 0),
  verification text not null default 'auto' check (
    verification in ('auto', 'needs_review', 'verified', 'rejected')
  ),
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_document_id, claim)
);

create index if not exists claims_company_idx on claims (user_id, company_symbol);
create index if not exists claims_document_idx on claims (source_document_id);
create index if not exists claims_review_idx on claims (user_id) where verification <> 'verified';

alter table claims enable row level security;

drop policy if exists "users manage own claims" on claims;
create policy "users manage own claims"
  on claims for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
