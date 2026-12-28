-- The ranking and stances as they stood on a day, to be judged later against KMI-30.
--
-- A record that could be edited or deleted after the results are in proves nothing,
-- so users can only add and read their own. It must be saved within a few days of the
-- prices it uses, so a start date cannot be picked with hindsight.

create table if not exists forward_tests (
  user_id uuid not null references auth.users(id) on delete cascade,
  started_on date not null,
  -- Which version of the ranking rules made it, so different rules are not mixed.
  method text not null,
  -- [{symbol, rank, score, price, shares, stance, confidence, fairValue}]
  entries jsonb not null check (jsonb_typeof(entries) = 'array' and jsonb_array_length(entries) > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, started_on)
);

alter table forward_tests enable row level security;

drop policy if exists "users read own forward tests" on forward_tests;
create policy "users read own forward tests"
  on forward_tests for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "users add own forward tests" on forward_tests;
create policy "users add own forward tests"
  on forward_tests for insert to authenticated
  with check (
    auth.uid() = user_id
    and started_on between (now() at time zone 'Asia/Karachi')::date - 4
                       and (now() at time zone 'Asia/Karachi')::date
  );
