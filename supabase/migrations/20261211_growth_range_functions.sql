-- Growth page aggregation in SQL, bounded by the created_at index.
-- (plpgsql with a custom plan per call: as plain SQL functions the planner used a generic plan that ignored the
-- date bounds and scanned the whole table, 18 to 31 s for 30 days instead of about 0.3 s.)
--
-- The Growth page used to read three views (analytics_position_daily, analytics_search_daily,
-- analytics_campaign_daily) that recompute from raw events, and paged them 500 rows at a time, so a
-- 30-day range re-ran a 3 s view about 32 times and hit the database statement timeout. These functions
-- return the page's own totals directly: one query per panel, a few rows each, with the same filters and
-- the same whole-UTC-day semantics as the views. p_from is the first UTC day, p_until is the day after
-- the last UTC day (exclusive). Safe to apply more than once.

-- Partial index so the campaign panel reads only UTM-tagged rows instead of every event in the range.
-- Built without blocking writes. (Run this statement on its own; CREATE INDEX CONCURRENTLY cannot run inside a transaction.)
create index concurrently if not exists site_events_utm_created_idx on public.site_events (created_at)
  where not excluded and (utm_source <> '' or utm_medium <> '' or utm_campaign <> '' or utm_content <> '');

create or replace function public.analytics_growth_positions(p_from date, p_until date)
returns table (source_component text, "position" integer, impressions bigint, product_clicks bigint)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
return query
  select coalesce(e.source_component, 'unknown'),
         coalesce(e."position", 0),
         count(*) filter (where e.event_type = 'product_impression'),
         count(*) filter (where e.event_type = 'product_click')
  from public.site_events e
  where not e.excluded
    and e.event_type in ('product_impression', 'product_click')
    and e.created_at >= (p_from::timestamp at time zone 'utc')
    and e.created_at <  (p_until::timestamp at time zone 'utc')
  group by 1, 2
  order by 3 desc, 2 asc, 1 asc
  limit 40;
end $$;

create or replace function public.analytics_growth_searches(p_from date, p_until date)
returns table (query text, searches bigint, zero_result_searches bigint, total_results bigint, search_clicks bigint, outbound_clicks bigint)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
return query
  with se as (
    select lower(btrim(e.query)) as q,
           count(*) as searches,
           count(*) filter (where coalesce(e.results_count, 0) = 0) as zero_result_searches,
           coalesce(sum(e.results_count), 0)::bigint as total_results
    from public.site_events e
    where not e.excluded and e.event_type = 'search' and e.query is not null and btrim(e.query) <> ''
      and e.created_at >= (p_from::timestamp at time zone 'utc') and e.created_at < (p_until::timestamp at time zone 'utc')
    group by 1
  ), sc as (
    select lower(btrim(e.query)) as q, count(*) as search_clicks
    from public.site_events e
    where not e.excluded and e.event_type = 'search_click' and e.query is not null and btrim(e.query) <> ''
      and e.created_at >= (p_from::timestamp at time zone 'utc') and e.created_at < (p_until::timestamp at time zone 'utc')
    group by 1
  ), so as (
    select lower(btrim(o.search_query)) as q, count(*) as outbound_clicks
    from public.outbound_clicks o
    where not o.excluded and o.search_query is not null and btrim(o.search_query) <> ''
      and o.created_at >= (p_from::timestamp at time zone 'utc') and o.created_at < (p_until::timestamp at time zone 'utc')
    group by 1
  )
  select coalesce(se.q, sc.q, so.q),
         coalesce(se.searches, 0), coalesce(se.zero_result_searches, 0), coalesce(se.total_results, 0),
         coalesce(sc.search_clicks, 0), coalesce(so.outbound_clicks, 0)
  from se full join sc on sc.q = se.q full join so on so.q = coalesce(se.q, sc.q)
  order by 2 desc, 1 asc
  limit 1000;
end $$;

-- Visitors and sessions are distinct counts per UTC day, summed over the days (what the page did with the view).
create or replace function public.analytics_growth_campaigns(p_from date, p_until date)
returns table (utm_source text, utm_medium text, utm_campaign text, utm_content text, visitors bigint, sessions bigint, product_views bigint, outbound_clicks bigint, outbound_sessions bigint)
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
return query
  with ev as (
    select (e.created_at at time zone 'utc')::date as day,
           coalesce(e.utm_source, '') as s, coalesce(e.utm_medium, '') as m, coalesce(e.utm_campaign, '') as c, coalesce(e.utm_content, '') as ct,
           count(distinct e.anonymous_user_id) as visitors, count(distinct e.session_id) as sessions,
           count(*) filter (where e.event_type = 'product_view') as product_views
    from public.site_events e
    where not e.excluded
      and (e.utm_source <> '' or e.utm_medium <> '' or e.utm_campaign <> '' or e.utm_content <> '')
      and e.created_at >= (p_from::timestamp at time zone 'utc') and e.created_at < (p_until::timestamp at time zone 'utc')
    group by 1, 2, 3, 4, 5
  ), ob as (
    select (o.created_at at time zone 'utc')::date as day,
           coalesce(o.utm_source, '') as s, coalesce(o.utm_medium, '') as m, coalesce(o.utm_campaign, '') as c,
           count(*) as outbound_clicks, count(distinct o.session_id) as outbound_sessions
    from public.outbound_clicks o
    where not o.excluded
      and (coalesce(o.utm_source, '') <> '' or coalesce(o.utm_medium, '') <> '' or coalesce(o.utm_campaign, '') <> '')
      and o.created_at >= (p_from::timestamp at time zone 'utc') and o.created_at < (p_until::timestamp at time zone 'utc')
    group by 1, 2, 3, 4
  ), joined as (
    select coalesce(ev.day, ob.day) as day,
           coalesce(ev.s, ob.s, '') as s, coalesce(ev.m, ob.m, '') as m, coalesce(ev.c, ob.c, '') as c, coalesce(ev.ct, '') as ct,
           coalesce(ev.visitors, 0) as visitors, coalesce(ev.sessions, 0) as sessions, coalesce(ev.product_views, 0) as product_views,
           coalesce(ob.outbound_clicks, 0) as outbound_clicks, coalesce(ob.outbound_sessions, 0) as outbound_sessions
    from ev full join ob on ob.day = ev.day and ob.s = ev.s and ob.m = ev.m and ob.c = ev.c
  )
  select s, m, c, ct, sum(visitors)::bigint, sum(sessions)::bigint, sum(product_views)::bigint, sum(outbound_clicks)::bigint, sum(outbound_sessions)::bigint
  from joined group by 1, 2, 3, 4
  order by 8 desc, 6 desc, 1 asc, 2 asc, 3 asc, 4 asc
  limit 30;
end $$;

revoke all on function public.analytics_growth_positions(date, date) from public, anon, authenticated;
revoke all on function public.analytics_growth_searches(date, date) from public, anon, authenticated;
revoke all on function public.analytics_growth_campaigns(date, date) from public, anon, authenticated;
grant execute on function public.analytics_growth_positions(date, date) to service_role;
grant execute on function public.analytics_growth_searches(date, date) to service_role;
grant execute on function public.analytics_growth_campaigns(date, date) to service_role;

notify pgrst, 'reload schema';
