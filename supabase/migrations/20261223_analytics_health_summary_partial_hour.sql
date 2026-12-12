-- Tracking health: a range that ends partway through an hour (any range ending today, because the end is clamped to the current time) was not
-- treated as hour-aligned, so the whole range was read live from site_events and timed out at 8 s. Stored hours now cover everything up to
-- the last whole hour before the end, and only the partial last hour is read live. The 23:59:59.999 rounding from 20261222 is kept.
-- Function body only; no table or data changes.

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
    -- Whole stored hours are used from the (hour-aligned) start up to the last whole hour before the end; the partial last hour is read live.
    select case when date_trunc('hour', p_start) = p_start
                then coalesce((select least(watermark, date_trunc('hour', pe.e)) from public.analytics_rollup_state where name = 'health'), '-infinity'::timestamptz)
                else '-infinity'::timestamptz end as wm, pe.e as pend
    from (select case when date_trunc('hour', p_end + interval '1 millisecond') = p_end + interval '1 millisecond' then p_end + interval '1 millisecond' else p_end end as e) pe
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
    where e.created_at >= greatest(p_start, st.wm) and e.created_at < st.pend and e.excluded is false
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

notify pgrst, 'reload schema';
