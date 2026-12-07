-- Per-visitor, per-day analytics roll-up. One small row per visitor per reporting day (and time zone),
-- written by /api/cron/daily from the raw events with the same definitions the dashboard uses.
--
-- Why per visitor: "likely human" is decided per visitor across the WHOLE selected range (a person who
-- views one page a day for a week is a real shopper, though each single day looks like a bounce). So
-- daily totals cannot simply be added up. Keeping each visitor's daily facts lets any range be classified
-- correctly in SQL and every person be counted once, without loading raw events into the app.
--
-- Safe to apply more than once. The admin falls back to raw events when these objects are missing.
-- Internal operating data: service role only.

create table if not exists public.analytics_visitor_day (
  tz text not null,
  day date not null,
  visitor_id text not null,
  page_views integer not null default 0,
  meaningful_actions integer not null default 0,
  session_ids text[] not null default '{}',
  engaged_session_ids text[] not null default '{}',
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  social boolean not null default false,
  impossible_device boolean not null default false,
  linux_chrome boolean not null default false,
  product_views integer not null default 0,
  product_clicks integer not null default 0,
  impressions integer not null default 0,
  searches integer not null default 0,
  zero_result_searches integer not null default 0,
  bag_adds integer not null default 0,
  brand_visits integer not null default 0,
  product_visits integer not null default 0,
  checkout_clicks integer not null default 0,
  raw_handoffs integer not null default 0,
  outbound_clicks integer not null default 0,
  sessions_with_page_view integer not null default 0,
  bounced_sessions integer not null default 0,
  intent_value numeric(12, 2) not null default 0,
  estimated_value numeric(12, 2) not null default 0,
  primary key (tz, day, visitor_id)
);

-- Dimension counts per visitor and day (brand clicks, searches, zero-result searches) so top lists can be
-- restricted to likely-human visitors without touching raw events.
create table if not exists public.analytics_visitor_day_dim (
  tz text not null,
  day date not null,
  visitor_id text not null,
  kind text not null,
  key text not null,
  n integer not null default 1,
  primary key (tz, day, visitor_id, kind, key)
);

alter table public.analytics_visitor_day enable row level security;
alter table public.analytics_visitor_day_dim enable row level security;
revoke all on table public.analytics_visitor_day from public, anon, authenticated, service_role;
revoke all on table public.analytics_visitor_day_dim from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.analytics_visitor_day to service_role;
grant select, insert, update, delete on public.analytics_visitor_day_dim to service_role;

-- Day-first index for the dimension join and for retention deletes.
create index if not exists analytics_visitor_day_dim_day_idx on public.analytics_visitor_day_dim (tz, day, kind);

comment on table public.analytics_visitor_day is
  'One row per visitor, reporting day and time zone, rebuilt from raw events by the daily cron. Service role only.';

-- analytics_range_summary: classifies every visitor over [p_from, p_to] with the same rules as
-- lib/analytics-audience.ts (analyzeAudience) and sums the headline metrics for likely-human visitors.
-- p_extra / p_extra_dim carry rows for days not yet stored (today), computed live by the app.
create or replace function public.analytics_range_summary(
  p_tz text,
  p_from date,
  p_to date,
  p_extra jsonb default '[]'::jsonb,
  p_extra_dim jsonb default '[]'::jsonb
) returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with vrows as (
    select * from public.analytics_visitor_day where tz = p_tz and day between p_from and p_to
    union all
    select * from jsonb_populate_recordset(null::public.analytics_visitor_day, p_extra)
  ),
  v as (
    select visitor_id,
      sum(page_views)::bigint as pv, sum(meaningful_actions)::bigint as ma,
      min(first_seen) as fs, max(last_seen) as ls,
      bool_or(social) as social, bool_or(impossible_device) as imp, bool_or(linux_chrome) as lc,
      sum(product_views)::bigint as product_views, sum(product_clicks)::bigint as product_clicks,
      sum(impressions)::bigint as impressions, sum(searches)::bigint as searches,
      sum(zero_result_searches)::bigint as zero_searches, sum(bag_adds)::bigint as bag_adds,
      sum(brand_visits)::bigint as brand_visits, sum(product_visits)::bigint as product_visits,
      sum(checkout_clicks)::bigint as checkout_clicks, sum(raw_handoffs)::bigint as raw_handoffs, sum(outbound_clicks)::bigint as outbound_clicks,
      sum(sessions_with_page_view)::bigint as sess_pv, sum(bounced_sessions)::bigint as bounced,
      sum(intent_value) as intent_value, sum(estimated_value) as estimated_value
    from vrows group by visitor_id
  ),
  vs as (
    select r.visitor_id, count(distinct sid) as n
    from vrows r, unnest(r.session_ids) as sid group by r.visitor_id
  ),
  c as (
    select v.*, coalesce(vs.n, 0) as sess,
      greatest(0, extract(epoch from (v.ls - v.fs))) as obs
    from v left join vs using (visitor_id)
  ),
  f as (
    select c.*,
      (c.ma > 0 or c.pv >= 2 or c.sess >= 2 or c.obs >= 30) as engaged,
      (c.pv <= 1 and c.ma = 0 and c.sess <= 1 and c.obs < 15) as short_passive
    from c
  ),
  k as (
    select f.*,
      (f.imp or (f.lc and f.short_passive and not f.social)) as suspected
    from f
  ),
  h as (
    select k.*, (not k.suspected and (k.social or not k.short_passive)) as human from k
  ),
  human_sessions as (
    select count(distinct sid) as n from vrows r join h using (visitor_id), unnest(r.session_ids) as sid where h.human
  ),
  human_engaged_sessions as (
    select count(distinct sid) as n from vrows r join h using (visitor_id), unnest(r.engaged_session_ids) as sid where h.human
  ),
  trend_base as (
    select r.day, count(*) filter (where r.page_views > 0) as recorded,
      count(*) filter (where h.human and r.page_views > 0) as visitors,
      coalesce(sum(r.outbound_clicks) filter (where h.human), 0) as outbound,
      coalesce(sum(r.intent_value) filter (where h.human), 0) as intent
    from vrows r join h using (visitor_id) group by r.day
  ),
  trend_sessions as (
    select r.day, count(distinct sid) as n
    from vrows r join h using (visitor_id), unnest(r.session_ids) as sid where h.human group by r.day
  ),
  dim_all as (
    select tz, day, visitor_id, kind, key, n from public.analytics_visitor_day_dim
      where tz = p_tz and day between p_from and p_to
    union all
    select tz, day, visitor_id, kind, key, n from jsonb_populate_recordset(null::public.analytics_visitor_day_dim, p_extra_dim)
  ),
  dim_top as (
    select kind, key, sum(n)::bigint as n,
      row_number() over (partition by kind order by sum(n) desc, key) as rn
    from dim_all d join h on h.visitor_id = d.visitor_id and h.human
    group by kind, key
  )
  select jsonb_build_object(
    'recorded', (select count(*) from h),
    'likelyHuman', (select count(*) from h where human),
    'engaged', (select count(*) from h where engaged),
    'social', (select count(*) from h where social),
    'suspected', (select count(*) from h where suspected),
    'unqualifiedBounces', (select count(*) from h where not suspected and short_passive and not social),
    'sessions', (select n from human_sessions),
    'engagedSessions', (select n from human_engaged_sessions),
    'bounceSessionsWithPageView', coalesce((select sum(sess_pv) from h where not suspected), 0),
    'bounceSessionsBounced', coalesce((select sum(bounced) from h where not suspected), 0),
    'pageViews', coalesce((select sum(pv) from h where human), 0),
    'productViews', coalesce((select sum(product_views) from h where human), 0),
    'productClicks', coalesce((select sum(product_clicks) from h where human), 0),
    'impressions', coalesce((select sum(impressions) from h where human), 0),
    'searches', coalesce((select sum(searches) from h where human), 0),
    'zeroResultSearches', coalesce((select sum(zero_searches) from h where human), 0),
    'bagAdds', coalesce((select sum(bag_adds) from h where human), 0),
    'brandVisits', coalesce((select sum(brand_visits) from h where human), 0),
    'productVisits', coalesce((select sum(product_visits) from h where human), 0),
    'checkoutClicks', coalesce((select sum(checkout_clicks) from h where human), 0),
    'rawHandoffs', coalesce((select sum(raw_handoffs) from h where human), 0),
    'shoppers', (select count(*) from h where human and (brand_visits + product_visits + checkout_clicks) > 0),
    'intentValue', coalesce((select sum(intent_value) from h where human), 0),
    'estimatedValue', coalesce((select sum(estimated_value) from h where human), 0),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', t.day, 'visitors', t.visitors, 'recordedVisitors', t.recorded,
        'sessions', coalesce(s.n, 0), 'outboundClicks', t.outbound, 'intentValue', t.intent
      ) order by t.day)
      from trend_base t left join trend_sessions s using (day)
    ), '[]'::jsonb),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('kind', kind, 'key', key, 'n', n) order by kind, rn)
      from dim_top where rn <= 12
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.analytics_range_summary(text, date, date, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_range_summary(text, date, date, jsonb, jsonb) to service_role;

-- Tell PostgREST about the new function and tables without a restart.
notify pgrst, 'reload schema';
