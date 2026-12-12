-- Deterministic review suggestions for items in the review queue.
--
-- One row per item, with every finding that was computed. The verdict is the
-- worst finding: `suspect` means a rule fired, `duplicate` means another row
-- already says this, `ok` means the checks ran and found nothing. Nothing here
-- changes a fact — a human still accepts or rejects; this only sorts the queue.

create table if not exists review_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_type text not null check (item_type in ('fact', 'claim', 'thesis', 'dividend')),
  item_id uuid not null,
  verdict text not null check (verdict in ('ok', 'suspect', 'duplicate', 'unrelated')),
  findings jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  unique (user_id, item_type, item_id)
);

create index if not exists review_suggestions_flagged_idx
  on review_suggestions (user_id, verdict)
  where verdict <> 'ok';

alter table review_suggestions enable row level security;

drop policy if exists "users manage own review suggestions" on review_suggestions;
create policy "users manage own review suggestions"
  on review_suggestions for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
