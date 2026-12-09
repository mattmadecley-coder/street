-- Per-run spend guard for AI product classification.
--
-- The classifier worker chains batches of 8 until the queue is empty, and each product sent to the AI
-- costs OpenRouter credit. This gives every "run" (a chain of batches) a budget that is kept in the
-- database, so it holds across serverless invocations, retries and overlapping workers.
--
-- Semantics
--   * unit    = one product sent to the AI (a low-confidence product may get one extra second-pass call;
--               that is not counted separately).
--   * run     = everything granted since the last time the guard was idle. A run ends, and the budget
--               resets, when no units have been granted for p_idle_seconds (at least 60). While the
--               chain keeps running the run continues; once the budget is used up nothing more is
--               granted, so the idle clock stops moving and a new run (and a fresh budget) can start
--               only after the idle window has passed.
--   * reserve = the worker asks for the number of products it is about to send and is granted at most
--               what is left. The check and the increment happen under a row lock, so concurrent
--               workers can never be granted more than the budget in total.
--   * retry   = every reservation carries a batch id. Asking again with the same id returns the same
--               grant and charges nothing more.
--   * refund  = units reserved but not actually sent (AI unreachable, so nothing was spent) are given
--               back. The refund is absolute per batch id (calling it twice changes nothing) and only
--               applies while the batch's run is still the current run.
-- A budget of 0 pauses classification.

create table if not exists public.classification_run_budget (
  id smallint primary key default 1 check (id = 1),
  run_id bigint not null default 1,
  run_started_at timestamptz not null default now(),
  last_grant_at timestamptz,
  units_used integer not null default 0 check (units_used >= 0),
  updated_at timestamptz not null default now()
);

insert into public.classification_run_budget (id) values (1) on conflict (id) do nothing;

create table if not exists public.classification_budget_batches (
  batch_id uuid primary key,
  run_id bigint not null,
  granted integer not null check (granted >= 0),
  refunded integer not null default 0 check (refunded >= 0),
  created_at timestamptz not null default now()
);

create index if not exists classification_budget_batches_created_idx
  on public.classification_budget_batches (created_at);

alter table public.classification_run_budget enable row level security;
alter table public.classification_budget_batches enable row level security;
revoke all on table public.classification_run_budget from anon, authenticated;
revoke all on table public.classification_budget_batches from anon, authenticated;
grant all on table public.classification_run_budget to service_role;
grant all on table public.classification_budget_batches to service_role;

create or replace function public.reserve_classification_budget(
  p_batch uuid,
  p_want integer,
  p_budget integer,
  p_idle_seconds integer default 3600
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  s public.classification_run_budget%rowtype;
  prior public.classification_budget_batches%rowtype;
  want integer := greatest(coalesce(p_want, 0), 0);
  budget integer := greatest(coalesce(p_budget, 0), 0);
  idle integer := greatest(coalesce(p_idle_seconds, 3600), 60);
  g integer;
begin
  -- The row lock serialises every concurrent reservation.
  select * into s from public.classification_run_budget where id = 1 for update;
  if not found then
    insert into public.classification_run_budget (id) values (1) on conflict (id) do nothing;
    select * into s from public.classification_run_budget where id = 1 for update;
  end if;

  -- Retry of a reservation we already made: same answer, no extra charge.
  select * into prior from public.classification_budget_batches where batch_id = p_batch;
  if found then
    return jsonb_build_object(
      'granted', prior.granted - prior.refunded,
      'used', s.units_used,
      'budget', budget,
      'run_id', s.run_id,
      'exhausted', s.units_used >= budget,
      'replayed', true
    );
  end if;

  -- A run that has been idle long enough is over: start a new one with a fresh budget.
  if s.last_grant_at is null or s.last_grant_at < now() - make_interval(secs => idle) then
    update public.classification_run_budget
    set run_id = run_id + 1, run_started_at = now(), last_grant_at = null, units_used = 0, updated_at = now()
    where id = 1
    returning * into s;
  end if;

  g := least(want, greatest(budget - s.units_used, 0));

  if g > 0 then
    update public.classification_run_budget
    set units_used = units_used + g, last_grant_at = now(), updated_at = now()
    where id = 1
    returning * into s;
    insert into public.classification_budget_batches (batch_id, run_id, granted) values (p_batch, s.run_id, g);
  end if;

  delete from public.classification_budget_batches where created_at < now() - interval '2 days';

  return jsonb_build_object(
    'granted', g,
    'used', s.units_used,
    'budget', budget,
    'run_id', s.run_id,
    'exhausted', s.units_used >= budget,
    'replayed', false
  );
end;
$$;

create or replace function public.release_classification_budget(
  p_batch uuid,
  p_unused integer
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  s public.classification_run_budget%rowtype;
  b public.classification_budget_batches%rowtype;
  target integer;
  delta integer;
begin
  select * into s from public.classification_run_budget where id = 1 for update;
  select * into b from public.classification_budget_batches where batch_id = p_batch for update;
  if not found then
    return 0;
  end if;

  target := least(greatest(coalesce(p_unused, 0), 0), b.granted);
  delta := target - b.refunded;
  if delta <= 0 then
    return 0;
  end if;

  update public.classification_budget_batches set refunded = target where batch_id = p_batch;
  if b.run_id = s.run_id then
    update public.classification_run_budget
    set units_used = greatest(units_used - delta, 0), updated_at = now()
    where id = 1;
  end if;
  return delta;
end;
$$;

revoke execute on function public.reserve_classification_budget(uuid, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.release_classification_budget(uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_classification_budget(uuid, integer, integer, integer) to service_role;
grant execute on function public.release_classification_budget(uuid, integer) to service_role;

comment on table public.classification_run_budget is
  'Singleton per-run spend budget for AI product classification (see the header of the migration for semantics).';
comment on table public.classification_budget_batches is
  'One row per budget reservation, so a retried reservation or refund is applied once.';
