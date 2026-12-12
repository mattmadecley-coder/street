-- Tracking health from an hourly per-visitor roll-up (supersedes the body of analytics_health_summary from 20261220).
--
-- Why: 20261220 answered Tracking health with live scans of site_events. In production a 30-day scan of ~143,000 events took
-- 3.6 s warm but 13 to 17 s when the host was busy or the pages were cold, which is over the 8-second API limit, so the page
-- fell back to the slow, truncated raw read. A one-time single-pass rewrite showed the same spread: the cost is reading the
-- rows, not the plan. So the counts are now kept per visitor per hour in a small table and only the last two hours are read live.
--
-- analytics_health_hour: one row per (hour, visitor id) with counts only (no metadata, no paths): events, events without a session
-- ID, browser/resource errors, page-load samples, summed load time and slow loads. Filled by analytics_health_refresh() every
-- 5 minutes (pg_cron where it exists), two hours behind live, re-deriving the last two hours each run. The functions join it to the
-- likely-human set exactly as the other tabs do. Visitors flagged excluded after their hour was stored keep their old counts in
-- this table until the next time that hour is re-derived (hours older than two hours are not re-derived); the same limitation the
-- component roll-up has.
-- Read-only for the app; service role can read. Safe to apply more than once.

create table if not exists public.analytics_health_hour (
  hour timestamptz not null,
  uid text not null,
  raw_n integer not null,
  nosess_n integer not null,
  tech_n integer not null,
  perf_n integer not null,
  load_sum numeric not null,
  slow_n integer not null,
  primary key (hour, uid)
);
alter table public.analytics_health_hour enable row level security;
revoke all on table public.analytics_health_hour from public, anon, authenticated, service_role;
grant select on public.analytics_health_hour to service_role;

-- Re-derives hours from site_events up to two hours ago. Call repeatedly until caughtUp is true (backfill); pg_cron does it every 5 min.
create or replace function public.analytics_health_refresh(p_max_span interval default interval '2 days')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old timestamptz; v_from timestamptz; v_new timestamptz; v_rows bigint := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('analytics_health_refresh')) then
    return jsonb_build_object('skipped', true);
  end if;
  select watermark into v_old from public.analytics_rollup_state where name = 'health';
  if v_old is null then
    select date_trunc('hour', min(created_at)) into v_old from public.site_events;
    v_from := v_old;
  else
    v_from := v_old - interval '2 hours';
  end if;
  if v_old is null then
    return jsonb_build_object('caughtUp', true, 'note', 'no events');
  end if;
  v_new := least(date_trunc('hour', now() - interval '2 hours'), v_old + p_max_span);
  if v_new > v_old then
    delete from public.analytics_health_hour where hour >= v_from;
    insert into public.analytics_health_hour (hour, uid, raw_n, nosess_n, tech_n, perf_n, load_sum, slow_n)
    select date_trunc('hour', e.created_at), coalesce(e.anonymous_user_id, ''), count(*),
      count(*) filter (where e.session_id is null or e.session_id = ''),
      count(*) filter (where e.event_type in ('javascript_error', 'unhandled_rejection', 'broken_image', 'admin_render_error')),
      count(*) filter (where e.event_type = 'page_performance'),
      coalesce(sum(case when e.event_type = 'page_performance' and e.metadata ->> 'loadMs' ~ '^[0-9]+(\.[0-9]+)?$' then (e.metadata ->> 'loadMs')::numeric else 0 end), 0),
      count(*) filter (where e.event_type = 'page_performance' and e.metadata ->> 'loadMs' ~ '^[0-9]+(\.[0-9]+)?$' and (e.metadata ->> 'loadMs')::numeric >= 3000)
    from public.site_events e
    where e.created_at >= v_from and e.created_at < v_new and e.excluded is false
    group by 1, 2;
    get diagnostics v_rows = row_count;
    insert into public.analytics_rollup_state (name, watermark, refreshed_at, rows_added)
      values ('health', v_new, now(), v_rows)
      on conflict (name) do update set watermark = excluded.watermark, refreshed_at = excluded.refreshed_at, rows_added = excluded.rows_added;
  else
    v_new := v_old;
  end if;
  return jsonb_build_object('watermark', v_new, 'rows', v_rows, 'caughtUp', v_new >= now() - interval '4 hours');
end;
$$;
revoke all on function public.analytics_health_refresh(interval) from public, anon, authenticated, service_role;

create or replace function public.analytics_health_summary(
  p_tz text,
  p_from date,
  p_to date,
  p_start timestamptz,
  p_end timestamptz,
  p_extra jsonb default '[]'::jsonb
) returns jsonb
language sql
stable
security invoker
set search_path = public
set jit = off
as $$
  with st as (
    -- Stored hours are used only when the range is hour-aligned; otherwise everything is read live (correct, slower).
    select case when date_trunc('hour', p_start) = p_start and date_trunc('hour', p_end) = p_end
                then coalesce((select least(watermark, p_end) from public.analytics_rollup_state where name = 'health'), '-infinity'::timestamptz)
                else '-infinity'::timestamptz end as wm
  ),
  h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  stored as (
    select s.uid, s.raw_n, s.nosess_n, s.tech_n, s.perf_n, s.load_sum, s.slow_n
    from public.analytics_health_hour s, st
    where s.hour >= p_start and s.hour < st.wm
  ),
  tail as (
    select coalesce(e.anonymous_user_id, '') as uid, count(*)::int as raw_n,
      (count(*) filter (where e.session_id is null or e.session_id = ''))::int as nosess_n,
      (count(*) filter (where e.event_type in ('javascript_error', 'unhandled_rejection', 'broken_image', 'admin_render_error')))::int as tech_n,
      (count(*) filter (where e.event_type = 'page_performance'))::int as perf_n,
      coalesce(sum(case when e.event_type = 'page_performance' and e.metadata ->> 'loadMs' ~ '^[0-9]+(\.[0-9]+)?$' then (e.metadata ->> 'loadMs')::numeric else 0 end), 0) as load_sum,
      (count(*) filter (where e.event_type = 'page_performance' and e.metadata ->> 'loadMs' ~ '^[0-9]+(\.[0-9]+)?$' and (e.metadata ->> 'loadMs')::numeric >= 3000))::int as slow_n
    from public.site_events e, st
    where e.created_at >= greatest(p_start, st.wm) and e.created_at < p_end and e.excluded is false
    group by 1
  ),
  parts as (
    select * from stored union all select * from tail
  ),
  per as (
    select uid, sum(raw_n) as raw_n, sum(nosess_n) as nosess_n, sum(tech_n) as tech_n, sum(perf_n) as perf_n,
      sum(load_sum) as load_sum, sum(slow_n) as slow_n
    from parts group by uid
  ),
  tot as (
    select coalesce(sum(p.raw_n), 0) as raw_n,
      coalesce(sum(p.raw_n) filter (where h.vid is not null), 0) as qual_n,
      coalesce(sum(p.nosess_n), 0) as nosess_n,
      coalesce(sum(p.tech_n) filter (where h.vid is not null), 0) as tech_n,
      coalesce(sum(p.perf_n) filter (where h.vid is not null), 0) as perf_n,
      coalesce(sum(p.load_sum) filter (where h.vid is not null), 0) as load_sum,
      coalesce(sum(p.slow_n) filter (where h.vid is not null), 0) as slow_n
    from per p left join h on h.vid = p.uid
  ),
  recent_raw as (
    select * from (
      select e.event_type, e.path, e.source_component, e.created_at, e.anonymous_user_id as uid
      from public.site_events e where e.event_type = 'javascript_error' and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      order by e.created_at desc limit 200) a
    union all
    select * from (
      select e.event_type, e.path, e.source_component, e.created_at, e.anonymous_user_id
      from public.site_events e where e.event_type = 'unhandled_rejection' and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      order by e.created_at desc limit 200) b
    union all
    select * from (
      select e.event_type, e.path, e.source_component, e.created_at, e.anonymous_user_id
      from public.site_events e where e.event_type = 'broken_image' and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      order by e.created_at desc limit 200) c
    union all
    select * from (
      select e.event_type, e.path, e.source_component, e.created_at, e.anonymous_user_id
      from public.site_events e where e.event_type = 'admin_render_error' and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      order by e.created_at desc limit 200) d
  ),
  recent as (
    select r.event_type, r.path, r.source_component, r.created_at
    from recent_raw r join h on h.vid = r.uid
    order by r.created_at desc limit 20
  )
  select jsonb_build_object(
    'techCount', (select tech_n from tot),
    'techRecent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from recent r), '[]'::jsonb),
    'perfCount', (select perf_n from tot),
    'avgLoadMs', (select case when perf_n > 0 then round(load_sum / perf_n) else 0 end from tot),
    'slowCount', (select slow_n from tot),
    'rawEvents', (select raw_n from tot),
    'qualifiedEvents', (select qual_n from tot),
    'missingSession', (select nosess_n from tot),
    'latestEvent', (select max(e.created_at) from public.site_events e where e.created_at >= p_start and e.created_at < p_end and e.excluded is false)
  );
$$;

revoke all on function public.analytics_health_summary(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_health_summary(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'street-analytics-health-refresh';
    perform cron.schedule('street-analytics-health-refresh', '*/5 * * * *', 'select public.analytics_health_refresh()');
  end if;
end
$cron$;

-- One-time backfill (run until it reports caughtUp): select public.analytics_health_refresh();

notify pgrst, 'reload schema';
