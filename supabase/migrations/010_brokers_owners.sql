-- Brokers and portfolio owners; link transactions to both.

create table brokers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  account_number text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table portfolio_owners (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  relationship text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create index brokers_user_idx on brokers (user_id, name);
create index portfolio_owners_user_idx on portfolio_owners (user_id, name);

alter table transactions
  add column if not exists broker_id uuid references brokers(id) on delete set null,
  add column if not exists portfolio_owner_id uuid references portfolio_owners(id) on delete set null;

create index transactions_broker_idx on transactions (user_id, broker_id);
create index transactions_owner_idx on transactions (user_id, portfolio_owner_id);

alter table brokers enable row level security;
alter table portfolio_owners enable row level security;

create policy "users manage own brokers"
  on brokers for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own portfolio owners"
  on portfolio_owners for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
