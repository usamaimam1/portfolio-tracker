-- Daily closing-price history used by holding price charts.

create table stock_price_history (
  symbol text not null,
  price_date date not null,
  close_price numeric(14, 4) not null check (close_price > 0),
  source text not null default 'psx_sync',
  updated_at timestamptz not null default now(),
  primary key (symbol, price_date)
);

create index stock_price_history_date_idx
  on stock_price_history (price_date desc);

alter table stock_price_history enable row level security;

create policy "stock price history is readable by authenticated users"
  on stock_price_history for select to authenticated using (true);

-- Seed any historical index snapshots already retained by the application.
-- The latest sync for each symbol/day is treated as that day's close.
insert into stock_price_history (symbol, price_date, close_price, source, updated_at)
select distinct on (
  ic.symbol,
  (s.synced_at at time zone 'Asia/Karachi')::date
)
  ic.symbol,
  (s.synced_at at time zone 'Asia/Karachi')::date,
  ic.price,
  'index_sync_backfill',
  s.synced_at
from index_constituents ic
join index_syncs s on s.id = ic.sync_id
where ic.price > 0
order by
  ic.symbol,
  (s.synced_at at time zone 'Asia/Karachi')::date,
  s.synced_at desc
on conflict (symbol, price_date) do update
set
  close_price = excluded.close_price,
  source = excluded.source,
  updated_at = excluded.updated_at;
