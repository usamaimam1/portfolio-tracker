-- Dividend statement fields for CDC/broker CSV imports.
-- amount remains net dividend (backward compatible with dashboard totals).

alter table dividends
  add column if not exists event_id text,
  add column if not exists security_name text,
  add column if not exists financial_year text,
  add column if not exists gross_amount numeric(14, 4),
  add column if not exists status text;

create unique index if not exists dividends_user_event_id_uidx
  on dividends (user_id, event_id)
  where event_id is not null;

create index if not exists dividends_user_status_idx
  on dividends (user_id, status);

comment on column dividends.amount is 'Net dividend amount (PKR)';
comment on column dividends.gross_amount is 'Gross dividend amount (PKR)';
comment on column dividends.event_id is 'Broker/CDC event id used for CSV dedupe';
