-- Audience tab in SQL, from the per-visitor daily roll-up (analytics_visitor_day) instead of up to 90 days of raw
-- events capped at 50,000 rows.
--
-- Why: the Audience tab loaded at least 90 days of raw events, newest first, stopped at 50,000 rows, and then
-- worked out "returning visitors", retention and the Estimated value from whatever was left. On a busy server
-- that meant a truncation banner even for 7 days, "Returning 0 / 100% first-time" on 30 days (the earlier
-- visits were cut off), and an Estimated value several times lower than the Overview. These functions answer
-- the same questions with one small query each. Safe to apply more than once. Service role only.

-- 1. Which visitors are likely human over [p_from, p_to]. Same rules as analytics_range_summary and
--    lib/analytics-audience.ts (analyzeAudience): impossible device signatures and Linux-Chrome passive
--    bounces are out; social visitors are in; passive one-page visits shorter than 15 seconds are out.
create or replace function public.analytics_human_visitors(
  p_tz text,
  p_from date,
  p_to date,
  p_extra jsonb default '[]'::jsonb
) returns table (vid text)
language sql
stable
security invoker
set search_path = public
as $$
  with vrows as (
    select * from public.analytics_visitor_day where tz = p_tz and day between p_from and p_to
    union all
    select * from jsonb_populate_recordset(null::public.analytics_visitor_day, p_extra) x where x.day between p_from and p_to
  ),
  v as (
    select visitor_id, sum(page_views)::bigint as pv, sum(meaningful_actions)::bigint as ma,
      min(first_seen) as fs, max(last_seen) as ls,
      bool_or(social) as social, bool_or(impossible_device) as imp, bool_or(linux_chrome) as lc
    from vrows group by visitor_id
  ),
  vs as (
    select r.visitor_id, count(distinct sid) as n
    from vrows r, unnest(r.session_ids) as sid group by r.visitor_id
  ),
  c as (
    select v.*, coalesce(vs.n, 0) as sess, greatest(0, extract(epoch from (v.ls - v.fs))) as obs
    from v left join vs using (visitor_id)
  ),
  k as (
    select c.*, (c.pv <= 1 and c.ma = 0 and c.sess <= 1 and c.obs < 15) as short_passive from c
  )
  select k.visitor_id as vid from k
  where not (k.imp or (k.lc and k.short_passive and not k.social))
    and (k.social or not k.short_passive);
$$;

revoke all on function public.analytics_human_visitors(text, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_human_visitors(text, date, date, jsonb) to service_role;

-- 2. Returning vs first-time visitors for the range, the daily new/returning points, and the retention panel
--    over the history window [p_hist_from, p_to]. A visitor is "returning" in the range when the roll-up has
--    seen their browser on a day before p_from. Retention is computed over visitors who are likely human across
--    the whole history window.
create or replace function public.analytics_audience_summary(
  p_tz text,
  p_from date,
  p_to date,
  p_hist_from date,
  p_extra jsonb default '[]'::jsonb
) returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with all_rows as (
    select * from public.analytics_visitor_day where tz = p_tz and day between p_hist_from and p_to
    union all
    select * from jsonb_populate_recordset(null::public.analytics_visitor_day, p_extra) x where x.day between p_hist_from and p_to
  ),
  hist_h as (select vid from public.analytics_human_visitors(p_tz, p_hist_from, p_to, p_extra)),
  range_h as (select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)),
  vis as (
    select r.visitor_id, min(r.day) as first_day, max(r.day) as last_day, count(distinct r.day) as days
    from all_rows r join hist_h h on h.vid = r.visitor_id group by r.visitor_id
  ),
  vsess as (
    select r.visitor_id, count(distinct sid) as n
    from all_rows r join hist_h h on h.vid = r.visitor_id, unnest(r.session_ids) as sid group by r.visitor_id
  ),
  ret as (
    select vis.*, (vis.last_day - vis.first_day) as elapsed,
      (coalesce(vsess.n, 0) > 1 or vis.days > 1) as did_return
    from vis left join vsess using (visitor_id)
  ),
  cohorts as (
    select first_day, count(*) as visitors, count(*) filter (where did_return) as returned
    from ret group by first_day order by first_day desc limit 14
  ),
  first_all as (select visitor_id, min(day) as fd from all_rows group by visitor_id),
  in_range as (
    select r.visitor_id, r.day from all_rows r join range_h h on h.vid = r.visitor_id
    where r.day between p_from and p_to and r.page_views > 0
  ),
  range_vis as (
    select i.visitor_id, f.fd from (select distinct visitor_id from in_range) i join first_all f using (visitor_id)
  ),
  points as (
    select i.day, count(distinct i.visitor_id) as total,
      count(distinct i.visitor_id) filter (where f.fd = i.day) as new_visitors
    from in_range i join first_all f using (visitor_id) group by i.day
  )
  select jsonb_build_object(
    'total', (select count(*) from ret),
    'returning', (select count(*) from ret where did_return),
    'day1', (select count(*) from ret where elapsed >= 1),
    'day7', (select count(*) from ret where elapsed >= 7),
    'day30', (select count(*) from ret where elapsed >= 30),
    'cohorts', coalesce((select jsonb_agg(jsonb_build_object('day', first_day, 'visitors', visitors, 'returned', returned) order by first_day desc) from cohorts), '[]'::jsonb),
    'rangeNew', (select count(*) from range_vis where fd >= p_from),
    'rangeReturning', (select count(*) from range_vis where fd < p_from),
    'points', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'new', new_visitors, 'total', total) order by day) from points), '[]'::jsonb)
  );
$$;

revoke all on function public.analytics_audience_summary(text, date, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_audience_summary(text, date, date, date, jsonb) to service_role;

-- 3. Traffic sources and devices for likely-human page views in the range, grouped in SQL (the app turns the
--    raw source tuples into the same labels the Overview uses). plpgsql with a custom plan per call so the
--    created_at bounds are used (see 20261211_growth_range_functions.sql).
create or replace function public.analytics_audience_mix(
  p_tz text,
  p_from date,
  p_to date,
  p_start timestamptz,
  p_end timestamptz,
  p_extra jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
stable
security invoker
set search_path = public
set plan_cache_mode = force_custom_plan
as $$
#variable_conflict use_column
begin
  return (
    with views as materialized (
      select e.anonymous_user_id as uid, e.utm_source as s, e.utm_campaign as c, e.referrer as ref, e.device_type as d
      from public.site_events e
      where e.created_at >= p_start and e.created_at < p_end and e.event_type = 'page_view' and not e.excluded
    ),
    h as materialized (select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)),
    pv as (
      select v.s, v.c,
        lower(regexp_replace(substring(v.ref from '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#@]*@)?([^/?#:]+)'), '^www\.', '')) as host,
        v.d
      from views v where v.uid in (select vid from h)
    ),
    src as (select s, c, host, count(*) as n from pv group by s, c, host order by n desc limit 300),
    dev as (select d, count(*) as n from pv group by d order by n desc limit 8)
    select jsonb_build_object(
      'sources', coalesce((select jsonb_agg(jsonb_build_object('s', s, 'c', c, 'h', host, 'n', n)) from src), '[]'::jsonb),
      'devices', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'n', n)) from dev), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.analytics_audience_mix(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_audience_mix(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';
