-- Per-user interest list of listings for research and optional planner inclusion.

create table watchlist_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  notes text,
  target_price numeric(14, 4),
  priority text not null default 'medium'
    check (priority in ('high', 'medium', 'low')),
  include_in_planning boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, symbol)
);

create index watchlist_items_user_planning_idx
  on watchlist_items (user_id, include_in_planning)
  where include_in_planning = true;

create index watchlist_items_user_priority_idx
  on watchlist_items (user_id, priority);

alter table watchlist_items enable row level security;

create policy "users manage own watchlist items"
  on watchlist_items for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
