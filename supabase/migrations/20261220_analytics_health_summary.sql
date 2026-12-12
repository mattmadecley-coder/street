-- Tracking health in SQL instead of the capped raw-event read.
--
-- Why: the Tracking health tab loaded up to 50,000 raw events (technical-error rows first) and counted them in
-- the app. For 30 days that took about a minute, and for ranges with more than 50,000 error rows the counts were
-- silently cut. This function answers the same questions in one query: how many browser / resource errors and
-- slow page loads there were among likely-human visitors, the newest 20 error rows, and the tracking-audit counts
-- (raw events, qualified events, events without a session ID, newest event). Likely-human visitors come from
-- analytics_human_visitors (same rules as every other tab). Read-only; no data is moved or deleted.
-- Safe to apply more than once. Service role only.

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
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  tech as (
    select e.event_type, e.path, e.source_component, e.created_at
    from public.site_events e join h on h.vid = e.anonymous_user_id
    where e.event_type in ('javascript_error', 'unhandled_rejection', 'broken_image', 'admin_render_error')
      and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
  ),
  perf as (
    select case when e.metadata ->> 'loadMs' ~ '^[0-9]+(\.[0-9]+)?$' then (e.metadata ->> 'loadMs')::numeric else 0 end as load_ms
    from public.site_events e join h on h.vid = e.anonymous_user_id
    where e.event_type = 'page_performance'
      and e.created_at >= p_start and e.created_at < p_end and e.excluded is false
  ),
  audit as (
    select count(*)::bigint as raw_events,
      count(h.vid)::bigint as qualified_events,
      count(*) filter (where e.session_id is null or e.session_id = '')::bigint as missing_session,
      max(e.created_at) as latest
    from public.site_events e left join h on h.vid = e.anonymous_user_id
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
  )
  select jsonb_build_object(
    'techCount', (select count(*) from tech),
    'techRecent', coalesce((select jsonb_agg(to_jsonb(t)) from (select * from tech order by created_at desc limit 20) t), '[]'::jsonb),
    'perfCount', (select count(*) from perf),
    'avgLoadMs', coalesce((select round(avg(load_ms)) from perf), 0),
    'slowCount', (select count(*) from perf where load_ms >= 3000),
    'rawEvents', (select raw_events from audit),
    'qualifiedEvents', (select qualified_events from audit),
    'missingSession', (select missing_session from audit),
    'latestEvent', (select latest from audit)
  );
$$;

revoke all on function public.analytics_health_summary(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_health_summary(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';
