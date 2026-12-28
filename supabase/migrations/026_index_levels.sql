-- Closing levels of an index, for comparing the portfolio with it.
--
-- Uploaded by the user from a history file they downloaded, so each user keeps
-- their own copy.

create table if not exists index_levels (
  user_id uuid not null references auth.users(id) on delete cascade,
  index_code text not null references indices(code),
  level_date date not null,
  close_level numeric(16, 4) not null check (close_level > 0),
  primary key (user_id, index_code, level_date)
);

alter table index_levels enable row level security;

drop policy if exists "users manage own index levels" on index_levels;
create policy "users manage own index levels"
  on index_levels for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
