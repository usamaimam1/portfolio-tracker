-- Sector tags and cash dividend receipts per holding.

create table holding_sectors (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  sector text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, symbol)
);

create index holding_sectors_user_sector_idx on holding_sectors (user_id, sector);

create table dividends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  payment_date date not null default current_date,
  amount numeric(14, 4) not null check (amount > 0),
  dividend_per_share numeric(14, 4),
  shares_eligible numeric(14, 4),
  broker_id uuid references brokers(id) on delete set null,
  portfolio_owner_id uuid references portfolio_owners(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);

create index dividends_user_date_idx on dividends (user_id, payment_date desc);
create index dividends_user_symbol_idx on dividends (user_id, symbol);

alter table holding_sectors enable row level security;
alter table dividends enable row level security;

create policy "users manage own holding sectors"
  on holding_sectors for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own dividends"
  on dividends for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
