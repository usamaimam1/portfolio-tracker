-- Current custody allocation for each holding, split by broker and portfolio owner.
-- This is intentionally separate from transaction history: correcting current custody
-- does not rewrite historical trades.

create table holding_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  broker_id uuid not null references brokers(id) on delete cascade,
  portfolio_owner_id uuid not null references portfolio_owners(id) on delete cascade,
  quantity numeric(14, 4) not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, symbol, broker_id, portfolio_owner_id)
);

create index holding_allocations_user_symbol_idx
  on holding_allocations (user_id, symbol);

alter table holding_allocations enable row level security;

create policy "users read own holding allocations"
  on holding_allocations for select to authenticated
  using (auth.uid() = user_id);

create policy "users insert valid holding allocations"
  on holding_allocations for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from brokers b
      where b.id = broker_id and b.user_id = auth.uid()
    )
    and exists (
      select 1 from portfolio_owners o
      where o.id = portfolio_owner_id and o.user_id = auth.uid()
    )
  );

create policy "users update own holding allocations"
  on holding_allocations for update to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from brokers b
      where b.id = broker_id and b.user_id = auth.uid()
    )
    and exists (
      select 1 from portfolio_owners o
      where o.id = portfolio_owner_id and o.user_id = auth.uid()
    )
  );

create policy "users delete own holding allocations"
  on holding_allocations for delete to authenticated
  using (auth.uid() = user_id);

create or replace function replace_holding_allocations(
  p_symbol text,
  p_allocations jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  normalized_symbol text := upper(trim(regexp_replace(p_symbol, 'XD$', '', 'i')));
begin
  if normalized_symbol = '' then
    raise exception 'Symbol is required';
  end if;

  if jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'Allocations must be an array';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_allocations)
      as x(broker_id uuid, portfolio_owner_id uuid, quantity numeric)
    where x.quantity <= 0
      or not exists (
        select 1 from brokers b
        where b.id = x.broker_id and b.user_id = auth.uid()
      )
      or not exists (
        select 1 from portfolio_owners o
        where o.id = x.portfolio_owner_id and o.user_id = auth.uid()
      )
  ) then
    raise exception 'Invalid broker, owner, or quantity';
  end if;

  delete from holding_allocations
  where user_id = auth.uid() and symbol = normalized_symbol;

  insert into holding_allocations (
    user_id,
    symbol,
    broker_id,
    portfolio_owner_id,
    quantity
  )
  select
    auth.uid(),
    normalized_symbol,
    x.broker_id,
    x.portfolio_owner_id,
    x.quantity
  from jsonb_to_recordset(p_allocations)
    as x(broker_id uuid, portfolio_owner_id uuid, quantity numeric);
end;
$$;
