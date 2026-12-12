-- Let a worker claim only the job kinds it can handle.
--
-- A single queue holds downloads, parsing, and (later) fact extraction. Without
-- a filter, whichever worker polls first takes the job and fails it, burning a
-- retry that belonged to a different stage.

drop function if exists claim_jobs(int, text);

create or replace function claim_jobs(
  p_limit int default 1,
  p_worker text default 'worker',
  p_kinds text[] default null
)
returns setof jobs
language sql
as $$
  with picked as (
    select id
    from jobs
    where status = 'queued'
      and run_after <= now()
      and (p_kinds is null or kind = any (p_kinds))
    order by run_after
    limit greatest(coalesce(p_limit, 1), 1)
    for update skip locked
  )
  update jobs j
     set status = 'running',
         attempts = j.attempts + 1,
         locked_by = p_worker,
         locked_at = now(),
         updated_at = now()
    from picked
   where j.id = picked.id
  returning j.*;
$$;

revoke all on function claim_jobs(int, text, text[]) from public;
grant execute on function claim_jobs(int, text, text[]) to service_role;
