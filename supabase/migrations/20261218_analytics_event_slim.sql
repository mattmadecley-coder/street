
-- Pre-aggregated event roll-up for the multi-day analytics functions (Discovery, Products & brands, Bag & checkout,
-- Audience traffic mix, Overview funnel).
--
-- Why: the API role cancels any statement after 8 s (a statement_timeout set on a function does NOT override it). These
-- functions read about 190 MB of scattered site_events pages, so a cold run (cache evicted on a small server) took 40 s
-- or more, was cancelled, and the page silently fell back to truncated raw events. They now read a narrow copy of only
-- the event types and columns they use (`analytics_event_slim`, a few tens of MB) plus an hourly count table for the
-- noisy component events (`analytics_component_hour`).
--
-- How it stays correct:
--   * A watermark per source (`analytics_rollup_state`). The feed view reads the roll-up before the watermark and the live
--     site_events after it, so a stalled refresh makes reads slower, never wrong. No watermark means every read is live.
--   * `analytics_slim_refresh()` is idempotent: it re-derives the last 15 minutes (events) and last 2 hours (component
--     hours) every run, and backfills in bounded steps. pg_cron runs it every 5 minutes inside this database.
--   * A trigger copies later `excluded` changes (flagged visitors, bot rules) into the roll-up.
--   * Only existing event columns are copied; no metadata blobs. Orders, refunds and sales tables are not touched.
-- Safe to apply more than once. Internal data: service role only. Each database (production, staging) keeps its own copy.

create table if not exists public.analytics_rollup_state (
  name text primary key,
  watermark timestamptz,
  refreshed_at timestamptz,
  rows_added bigint not null default 0,
  note text
);

create table if not exists public.analytics_event_slim (
  id uuid primary key,
  created_at timestamptz not null,
  uid text,
  sid text,
  event_type text not null,
  excluded boolean not null default false,
  brand_slug text,
  pkey text,
  ptitle text,
  q text,
  results_count integer,
  category text,
  sort_key text,
  filters text[],
  comp text,
  utm_source text,
  utm_campaign text,
  ref_host text,
  device_type text,
  subtotal numeric
);
create index if not exists analytics_event_slim_created_idx on public.analytics_event_slim (created_at);

create table if not exists public.analytics_component_hour (
  hour timestamptz not null,
  uid text not null,
  comp text not null,
  n integer not null,
  primary key (hour, uid, comp)
);

alter table public.analytics_rollup_state enable row level security;
alter table public.analytics_event_slim enable row level security;
alter table public.analytics_component_hour enable row level security;
revoke all on table public.analytics_rollup_state, public.analytics_event_slim, public.analytics_component_hour
  from public, anon, authenticated, service_role;
grant select on public.analytics_rollup_state, public.analytics_event_slim, public.analytics_component_hour to service_role;

-- The slim copy of the raw events, derived once from site_events (same expressions the functions used to run per call).
create or replace view public.analytics_event_slim_src with (security_invoker = true) as
select
  e.id,
  e.created_at,
  e.anonymous_user_id as uid,
  e.session_id as sid,
  e.event_type,
  e.excluded,
  e.brand_slug,
  case when e.event_type in ('product_impression', 'product_click', 'product_view') then
    left(coalesce(case when jsonb_typeof(e.metadata -> 'productSlug') = 'string' then e.metadata ->> 'productSlug' end,
                  substring(e.path from '^/products/([^/?]+)'), e.product_id::text), 300) end as pkey,
  case when e.event_type in ('product_impression', 'product_click', 'product_view') then
    left(case when jsonb_typeof(e.metadata -> 'productTitle') = 'string' then e.metadata ->> 'productTitle' end, 300) end as ptitle,
  case when e.event_type = 'search' then lower(btrim(e.query)) end as q,
  case when e.event_type = 'search' then e.results_count end as results_count,
  case when e.event_type in ('category_view', 'product_view') then coalesce(e.street_category, e.street_group) end as category,
  case when e.event_type = 'sort_changed' and jsonb_typeof(e.metadata -> 'sort') = 'string' then e.metadata ->> 'sort' end as sort_key,
  case when e.event_type = 'filter_applied' and jsonb_typeof(e.metadata) = 'object' then
    (select array_agg(kv.key || ': ' || (kv.value #>> '{}') order by kv.key)
       from jsonb_each(e.metadata) kv where jsonb_typeof(kv.value) in ('string', 'number')) end as filters,
  e.source_component as comp,
  case when e.event_type = 'page_view' then e.utm_source end as utm_source,
  case when e.event_type = 'page_view' then e.utm_campaign end as utm_campaign,
  case when e.event_type = 'page_view' then
    lower(regexp_replace(substring(e.referrer from '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#@]*@)?([^/?#:]+)'), '^www\.', '')) end as ref_host,
  case when e.event_type = 'page_view' then e.device_type end as device_type,
  case when e.event_type in ('add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click')
        and jsonb_typeof(e.metadata -> 'subtotal') = 'number' then (e.metadata ->> 'subtotal')::numeric end as subtotal
from public.site_events e
where e.event_type in ('product_impression', 'product_click', 'product_view', 'search', 'category_view', 'filter_applied',
                       'sort_changed', 'add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click', 'page_view');

-- What the analytics functions read: the roll-up before the watermark, live events after it.
create or replace view public.analytics_event_feed with (security_invoker = true) as
select s.id, s.created_at, s.uid, s.sid, s.event_type, s.excluded, s.brand_slug, s.pkey, s.ptitle, s.q, s.results_count,
       s.category, s.sort_key, s.filters, s.comp, s.utm_source, s.utm_campaign, s.ref_host, s.device_type, s.subtotal
from public.analytics_event_slim s
where s.created_at < coalesce((select watermark from public.analytics_rollup_state where name = 'events'), '-infinity'::timestamptz)
union all
select r.id, r.created_at, r.uid, r.sid, r.event_type, r.excluded, r.brand_slug, r.pkey, r.ptitle, r.q, r.results_count,
       r.category, r.sort_key, r.filters, r.comp, r.utm_source, r.utm_campaign, r.ref_host, r.device_type, r.subtotal
from public.analytics_event_slim_src r
where r.created_at >= coalesce((select watermark from public.analytics_rollup_state where name = 'events'), '-infinity'::timestamptz);

revoke all on public.analytics_event_slim_src, public.analytics_event_feed from public, anon, authenticated, service_role;
grant select on public.analytics_event_slim_src, public.analytics_event_feed to service_role;

-- Component counts for events NOT in the slim copy (broken images, performance beacons, errors, ...): hourly roll-up for
-- whole hours before the watermark, live counts for the partial edges and the recent tail. Same result as the old
-- per-call "group by visitor, component" over excluded-false events.
create or replace function public.analytics_component_other(p_start timestamptz, p_end timestamptz)
returns table (uid text, comp text, n bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with b as (
    select
      case when lo < hi then lo else p_end end as eff_lo,
      case when lo < hi then hi else p_end end as eff_hi
    from (
      select case when p_start = date_trunc('hour', p_start) then p_start else date_trunc('hour', p_start) + interval '1 hour' end as lo,
             least(date_trunc('hour', p_end), coalesce((select watermark from public.analytics_rollup_state where name = 'components'), '-infinity'::timestamptz)) as hi
    ) x
  )
  select c.u, c.k, sum(c.m)::bigint
  from (
    select h.uid as u, h.comp as k, h.n::bigint as m
    from public.analytics_component_hour h, b
    where h.hour >= b.eff_lo and h.hour < b.eff_hi
    union all
    select e.anonymous_user_id, e.source_component, count(*)
    from public.site_events e
    where e.created_at >= p_start and e.created_at < (select eff_lo from b) and e.excluded is false
      and e.source_component is not null and e.anonymous_user_id is not null
      and e.event_type not in ('product_impression', 'product_click', 'product_view', 'search', 'category_view', 'filter_applied',
                               'sort_changed', 'add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click', 'page_view')
    group by 1, 2
    union all
    select e.anonymous_user_id, e.source_component, count(*)
    from public.site_events e
    where e.created_at >= (select eff_hi from b) and e.created_at < p_end and e.excluded is false
      and e.source_component is not null and e.anonymous_user_id is not null
      and e.event_type not in ('product_impression', 'product_click', 'product_view', 'search', 'category_view', 'filter_applied',
                               'sort_changed', 'add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click', 'page_view')
    group by 1, 2
  ) c
  group by c.u, c.k;
$$;
revoke all on function public.analytics_component_other(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.analytics_component_other(timestamptz, timestamptz) to service_role;

-- Refresh / backfill. Idempotent; each call advances by at most p_max_span so the first run backfills in steps
-- (call it repeatedly until `caughtUp` is true). Called by pg_cron every 5 minutes.
create or replace function public.analytics_slim_refresh(p_max_span interval default interval '2 days')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old timestamptz; v_from timestamptz; v_new timestamptz; v_rows bigint := 0;
  v_cold timestamptz; v_cfrom timestamptz; v_cnew timestamptz; v_crows bigint := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('analytics_slim_refresh')) then
    return jsonb_build_object('skipped', true);
  end if;

  select watermark into v_old from public.analytics_rollup_state where name = 'events';
  if v_old is null then
    select date_trunc('hour', min(created_at)) into v_old from public.site_events;
    v_from := v_old;
  else
    v_from := v_old - interval '15 minutes';
  end if;
  if v_old is not null then
    v_new := least(date_trunc('minute', now() - interval '2 minutes'), v_old + p_max_span);
    if v_new > v_old then
      delete from public.analytics_event_slim where created_at >= v_from;
      insert into public.analytics_event_slim (id, created_at, uid, sid, event_type, excluded, brand_slug, pkey, ptitle, q,
        results_count, category, sort_key, filters, comp, utm_source, utm_campaign, ref_host, device_type, subtotal)
      select id, created_at, uid, sid, event_type, excluded, brand_slug, pkey, ptitle, q, results_count, category, sort_key,
             filters, comp, utm_source, utm_campaign, ref_host, device_type, subtotal
      from public.analytics_event_slim_src where created_at >= v_from and created_at < v_new;
      get diagnostics v_rows = row_count;
      insert into public.analytics_rollup_state (name, watermark, refreshed_at, rows_added)
        values ('events', v_new, now(), v_rows)
        on conflict (name) do update set watermark = excluded.watermark, refreshed_at = excluded.refreshed_at, rows_added = excluded.rows_added;
    else
      v_new := v_old;
    end if;
  end if;

  select watermark into v_cold from public.analytics_rollup_state where name = 'components';
  if v_cold is null then
    select date_trunc('hour', min(created_at)) into v_cold from public.site_events;
    v_cfrom := v_cold;
  else
    v_cfrom := v_cold - interval '2 hours';
  end if;
  if v_cold is not null then
    v_cnew := least(date_trunc('hour', now() - interval '2 hours'), v_cold + p_max_span);
    if v_cnew > v_cold then
      delete from public.analytics_component_hour where hour >= v_cfrom;
      insert into public.analytics_component_hour (hour, uid, comp, n)
      select date_trunc('hour', e.created_at), e.anonymous_user_id, e.source_component, count(*)
      from public.site_events e
      where e.created_at >= v_cfrom and e.created_at < v_cnew and e.excluded is false
        and e.source_component is not null and e.anonymous_user_id is not null
        and e.event_type not in ('product_impression', 'product_click', 'product_view', 'search', 'category_view', 'filter_applied',
                                 'sort_changed', 'add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click', 'page_view')
      group by 1, 2, 3;
      get diagnostics v_crows = row_count;
      insert into public.analytics_rollup_state (name, watermark, refreshed_at, rows_added)
        values ('components', v_cnew, now(), v_crows)
        on conflict (name) do update set watermark = excluded.watermark, refreshed_at = excluded.refreshed_at, rows_added = excluded.rows_added;
    else
      v_cnew := v_cold;
    end if;
  end if;

  return jsonb_build_object('eventsWatermark', v_new, 'eventsRows', v_rows, 'componentsWatermark', v_cnew,
    'componentRows', v_crows,
    'caughtUp', coalesce(v_new >= now() - interval '10 minutes', false) and coalesce(v_cnew >= now() - interval '4 hours', false));
end;
$$;
revoke all on function public.analytics_slim_refresh(interval) from public, anon, authenticated, service_role;

-- Observability: how fresh the roll-up is and how big. Read-only.
create or replace function public.analytics_slim_status()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'events', (select jsonb_build_object('watermark', watermark, 'lagMinutes', round(extract(epoch from (now() - watermark)) / 60), 'refreshedAt', refreshed_at)
               from public.analytics_rollup_state where name = 'events'),
    'components', (select jsonb_build_object('watermark', watermark, 'lagMinutes', round(extract(epoch from (now() - watermark)) / 60), 'refreshedAt', refreshed_at)
               from public.analytics_rollup_state where name = 'components'),
    'slimRows', (select count(*) from public.analytics_event_slim),
    'componentRows', (select count(*) from public.analytics_component_hour)
  );
$$;
revoke all on function public.analytics_slim_status() from public, anon, authenticated;
grant execute on function public.analytics_slim_status() to service_role;

-- Later changes to site_events.excluded (flagged visitors, bot rules) flow into the roll-up.
create or replace function public.analytics_slim_excluded_sync() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.excluded is distinct from old.excluded then
    update public.analytics_event_slim set excluded = new.excluded where id = new.id;
    if new.source_component is not null and new.anonymous_user_id is not null
       and new.event_type not in ('product_impression', 'product_click', 'product_view', 'search', 'category_view', 'filter_applied',
                                  'sort_changed', 'add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click', 'page_view')
       and new.created_at < coalesce((select watermark from public.analytics_rollup_state where name = 'components'), '-infinity'::timestamptz) then
      if new.excluded then
        update public.analytics_component_hour set n = n - 1
          where hour = date_trunc('hour', new.created_at) and uid = new.anonymous_user_id and comp = new.source_component;
        delete from public.analytics_component_hour
          where hour = date_trunc('hour', new.created_at) and uid = new.anonymous_user_id and comp = new.source_component and n <= 0;
      else
        insert into public.analytics_component_hour (hour, uid, comp, n)
          values (date_trunc('hour', new.created_at), new.anonymous_user_id, new.source_component, 1)
          on conflict (hour, uid, comp) do update set n = public.analytics_component_hour.n + 1;
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.analytics_slim_excluded_sync() from public, anon, authenticated, service_role;
drop trigger if exists site_events_slim_excluded_sync on public.site_events;
create trigger site_events_slim_excluded_sync
  after update of excluded on public.site_events
  for each row when (old.excluded is distinct from new.excluded)
  execute function public.analytics_slim_excluded_sync();

-- ---------------------------------------------------------------------------------------------------------------------
-- The functions below keep their signatures and results; only the source of the raw rows changes.
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.analytics_overview_funnel(
  p_tz text, p_from date, p_to date, p_start timestamptz, p_end timestamptz, p_extra jsonb default '[]'::jsonb
) returns jsonb
language sql stable security invoker set search_path = public
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  ev_raw as materialized (
    select e.uid, e.event_type
    from public.analytics_event_feed e
    where e.created_at >= p_start and e.created_at < p_end
      and e.event_type in ('product_view', 'add_to_cart')
  ),
  ev as (select r.uid, r.event_type from ev_raw r join h on h.vid = r.uid),
  oc_raw as materialized (
    select c.anonymous_user_id as uid, c.source_component
    from public.outbound_clicks c
    where c.created_at >= p_start and c.created_at < p_end
  ),
  oc as (select r.uid, r.source_component from oc_raw r join h on h.vid = r.uid)
  select jsonb_build_object(
    'visitors', (select count(*) from h),
    'productViewers', (select count(distinct uid) from ev where event_type = 'product_view'),
    'bagAdders', (select count(distinct uid) from ev where event_type = 'add_to_cart'),
    'buyNow', (select count(distinct uid) from oc where source_component in ('product_page', 'product_mobile_bar')),
    'bagCheckout', (select count(distinct uid) from oc where source_component = 'cart'),
    'brandVisit', (select count(distinct uid) from oc where source_component = 'brand_page'),
    'otherOutbound', (select count(distinct uid) from oc where source_component is null or source_component not in ('product_page', 'product_mobile_bar', 'cart', 'brand_page')),
    'shoppers', (select count(distinct uid) from oc)
  );
$$;
revoke all on function public.analytics_overview_funnel(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_overview_funnel(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

create or replace function public.analytics_audience_mix(
  p_tz text, p_from date, p_to date, p_start timestamptz, p_end timestamptz, p_extra jsonb default '[]'::jsonb
) returns jsonb
language plpgsql stable security invoker set search_path = public set plan_cache_mode = force_custom_plan
as $$
#variable_conflict use_column
begin
  return (
    with views as materialized (
      select e.uid, e.utm_source as s, e.utm_campaign as c, e.ref_host as host, e.device_type as d
      from public.analytics_event_feed e
      where e.created_at >= p_start and e.created_at < p_end and e.event_type = 'page_view' and not e.excluded
    ),
    h as materialized (select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)),
    pv as (select v.s, v.c, v.host, v.d from views v where v.uid in (select vid from h)),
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

create or replace function public.analytics_commerce_summary(
  p_tz text, p_from date, p_to date, p_start timestamptz, p_end timestamptz, p_extra jsonb default '[]'::jsonb
) returns jsonb
language sql stable security invoker set search_path = public
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  bag_raw as materialized (
    select e.uid, e.sid, e.event_type, e.brand_slug, e.created_at, e.subtotal
    from public.analytics_event_feed e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('add_to_cart', 'add_to_cart_blocked', 'cart_checkout_click')
  ),
  bag as (select r.* from bag_raw r join h on h.vid = r.uid),
  oc_raw as materialized (
    select c.anonymous_user_id as uid, c.brand_slug
    from public.outbound_clicks c
    where c.created_at >= p_start and c.created_at < p_end and c.excluded is false
  ),
  oc as (select r.* from oc_raw r join h on h.vid = r.uid),
  valued as (
    select distinct on (coalesce(sid, uid, 'unknown'), coalesce(brand_slug, 'unknown')) subtotal
    from bag where event_type = 'cart_checkout_click' and subtotal > 0
    order by coalesce(sid, uid, 'unknown'), coalesce(brand_slug, 'unknown'), created_at desc
  )
  select jsonb_build_object(
    'bagAdds', (select count(*) from bag where event_type = 'add_to_cart'),
    'bagAddSessions', (select count(distinct sid) from bag where event_type = 'add_to_cart' and sid is not null),
    'blocked', (select count(*) from bag where event_type = 'add_to_cart_blocked'),
    'checkoutClicks', (select count(*) from bag where event_type = 'cart_checkout_click'),
    'checkoutSessions', (select count(distinct sid) from bag where event_type = 'cart_checkout_click' and sid is not null),
    'checkoutShoppers', (select count(distinct uid) from bag where event_type = 'cart_checkout_click' and uid is not null),
    'checkoutIntentValue', coalesce((select sum(subtotal) from valued), 0),
    'addByBrand', coalesce((select jsonb_agg(jsonb_build_array(brand_slug, n) order by n desc, brand_slug) from (select brand_slug, count(*) as n from bag where event_type = 'add_to_cart' and brand_slug is not null group by brand_slug order by n desc, brand_slug limit 12) a), '[]'),
    'checkoutByBrand', coalesce((select jsonb_agg(jsonb_build_array(brand_slug, n) order by n desc, brand_slug) from (select brand_slug, count(*) as n from bag where event_type = 'cart_checkout_click' and brand_slug is not null group by brand_slug order by n desc, brand_slug limit 12) a), '[]'),
    'outboundByBrand', coalesce((select jsonb_agg(jsonb_build_array(brand_slug, n) order by n desc, brand_slug) from (select brand_slug, count(*) as n from oc where brand_slug is not null group by brand_slug order by n desc, brand_slug limit 12) a), '[]')
  );
$$;

revoke all on function public.analytics_commerce_summary(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_commerce_summary(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

create or replace function public.analytics_discovery_summary(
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
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  -- Searches, category views, filters and sorts: small event types, narrow columns.
  small_raw as materialized (
    select e.uid, e.sid, e.event_type, e.q, e.results_count, e.category, e.sort_key, e.filters
    from public.analytics_event_feed e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('search', 'category_view', 'product_view', 'filter_applied', 'sort_changed')
  ),
  small as (select r.* from small_raw r join h on h.vid = r.uid),
  -- Product impressions are the biggest event type; keep only the product key.
  prod_raw as materialized (
    select e.uid, e.event_type, e.brand_slug, e.pkey, e.ptitle
    from public.analytics_event_feed e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('product_impression', 'product_click', 'product_view')
  ),
  prod as (select r.* from prod_raw r join h on h.vid = r.uid where r.pkey is not null),
  comp_raw as materialized (
    select uid, comp, sum(n) as n from (
      select e.uid, e.comp, count(*) as n
      from public.analytics_event_feed e
      where e.created_at >= p_start and e.created_at < p_end and e.excluded is false and e.comp is not null
      group by e.uid, e.comp
      union all
      select o.uid, o.comp, o.n from public.analytics_component_other(p_start, p_end) o
    ) x group by uid, comp
  ),
  oc_raw as materialized (
    select c.anonymous_user_id as uid, c.session_id, c.source_component, c.product_slug, c.product_title, c.brand_slug,
           nullif(c.product_price::numeric, 0) as price
    from public.outbound_clicks c
    where c.created_at >= p_start and c.created_at < p_end and c.excluded is false
  ),
  oc as (select r.* from oc_raw r join h on h.vid = r.uid),
  prod_rows as (
    select pkey,
           max(ptitle) as title,
           min(brand_slug) as brand,
           count(*) filter (where event_type = 'product_impression') as impressions,
           count(*) filter (where event_type = 'product_click') as clicks,
           count(*) filter (where event_type = 'product_view') as views
    from prod group by pkey
  ),
  oc_rows as (
    select product_slug as pkey, max(product_title) as title, min(brand_slug) as brand, count(*) as outbound
    from oc where product_slug is not null group by product_slug
  ),
  oc_intent as (
    select product_slug as pkey, sum(price) as intent
    from (
      select distinct on (coalesce(session_id, uid, 'unknown'), product_slug) product_slug, price
      from oc where product_slug is not null and price is not null
    ) d group by product_slug
  ),
  products as (
    select coalesce(p.pkey, o.pkey) as slug,
           coalesce(o.title, p.title, coalesce(p.pkey, o.pkey)) as title,
           coalesce(p.brand, o.brand, 'Unknown') as brand,
           coalesce(p.impressions, 0) as impressions, coalesce(p.clicks, 0) as clicks, coalesce(p.views, 0) as views,
           coalesce(o.outbound, 0) as outbound, coalesce(i.intent, 0) as intent_value
    from prod_rows p full join oc_rows o on o.pkey = p.pkey
    left join oc_intent i on i.pkey = coalesce(p.pkey, o.pkey)
    order by coalesce(o.outbound, 0) desc, coalesce(p.impressions, 0) desc, coalesce(p.views, 0) desc
    limit 30
  ),
  search_rows as (
    select q, count(*) as searches, coalesce(sum(results_count), 0) as total_results,
           count(*) filter (where results_count = 0) as zero
    from small where event_type = 'search' and q is not null and q <> '' group by q
  ),
  filter_rows as (
    select f as label, count(*) as n
    from small, lateral unnest(small.filters) f
    where small.event_type = 'filter_applied'
    group by 1
  ),
  comp_all as (
    select comp, sum(n) as n from (
      select r.comp, r.n from comp_raw r join h on h.vid = r.uid
      union all
      select source_component, 1 from oc where source_component is not null
    ) x(comp, n) group by comp
  )
  select jsonb_build_object(
    'searchSessions', (select count(distinct sid) from small where event_type = 'search' and sid is not null),
    'productViewSessions', (select count(distinct sid) from small where event_type = 'product_view' and sid is not null),
    'outboundSessions', (select count(distinct session_id) from oc where session_id is not null),
    'topSearches', coalesce((select jsonb_agg(jsonb_build_array(q, searches) order by searches desc, q) from (select q, searches from search_rows order by searches desc, q limit 12) s), '[]'),
    'zeroSearches', coalesce((select jsonb_agg(jsonb_build_array(q, zero) order by zero desc, q) from (select q, zero from search_rows where zero > 0 order by zero desc, q limit 12) s), '[]'),
    'searchGaps', coalesce((select jsonb_agg(jsonb_build_object('query', q, 'searches', searches, 'totalResults', total_results, 'zero', zero, 'averageResults', case when searches > 0 then total_results::numeric / searches else 0 end) order by searches desc, q)
                  from (select * from search_rows where zero > 0 or (case when searches > 0 then total_results::numeric / searches else 0 end) <= 5 order by searches desc, q limit 20) g), '[]'),
    'topCategories', coalesce((select jsonb_agg(jsonb_build_array(category, n) order by n desc, category) from (select category, count(*) as n from small where event_type in ('category_view', 'product_view') and category is not null group by category order by n desc, category limit 12) c), '[]'),
    'topComponents', coalesce((select jsonb_agg(jsonb_build_array(comp, n) order by n desc, comp) from (select comp, n from comp_all order by n desc, comp limit 12) c), '[]'),
    'sorts', coalesce((select jsonb_agg(jsonb_build_array(sort_key, n) order by n desc, sort_key) from (select sort_key, count(*) as n from small where sort_key is not null group by sort_key order by n desc, sort_key limit 10) c), '[]'),
    'filters', coalesce((select jsonb_agg(jsonb_build_array(label, n) order by n desc, label) from (select label, n from filter_rows order by n desc, label limit 20) c), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'title', title, 'brand', brand, 'impressions', impressions, 'clicks', clicks, 'views', views, 'outbound', outbound, 'intentValue', intent_value) order by outbound desc, impressions desc, views desc) from products), '[]')
  );
$$;

revoke all on function public.analytics_discovery_summary(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_discovery_summary(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

create or replace function public.analytics_catalog_summary(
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
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  prod_raw as materialized (
    select e.uid, e.sid, e.event_type, e.brand_slug, e.pkey, e.ptitle
    from public.analytics_event_feed e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('product_impression', 'product_click', 'product_view')
  ),
  prod_all as materialized (select r.* from prod_raw r join h on h.vid = r.uid),
  prod as (select * from prod_all where pkey is not null),
  oc_raw as materialized (
    select c.anonymous_user_id as uid, c.session_id, c.product_slug, c.product_title, c.brand_slug, c.created_at,
           coalesce(c.product_slug, c.product_id::text, c.destination_url) as pkey2,
           nullif(c.product_price::numeric, 0) as price
    from public.outbound_clicks c
    where c.created_at >= p_start and c.created_at < p_end and c.excluded is false
  ),
  oc as materialized (select r.* from oc_raw r join h on h.vid = r.uid),
  prod_rows as (
    select pkey, max(ptitle) as title, min(brand_slug) as brand,
           count(*) filter (where event_type = 'product_impression') as impressions,
           count(*) filter (where event_type = 'product_click') as clicks,
           count(*) filter (where event_type = 'product_view') as views
    from prod group by pkey
  ),
  oc_rows as (
    select product_slug as pkey, max(product_title) as title, min(brand_slug) as brand, count(*) as outbound
    from oc where product_slug is not null group by product_slug
  ),
  oc_intent as (
    select product_slug as pkey, sum(price) as intent
    from (
      select distinct on (coalesce(session_id, uid, 'unknown'), product_slug) product_slug, price
      from oc where product_slug is not null and price is not null
    ) d group by product_slug
  ),
  products as (
    select coalesce(p.pkey, o.pkey) as slug,
           coalesce(o.title, p.title, coalesce(p.pkey, o.pkey)) as title,
           coalesce(p.brand, o.brand, 'Unknown') as brand,
           coalesce(p.impressions, 0) as impressions, coalesce(p.clicks, 0) as clicks, coalesce(p.views, 0) as views,
           coalesce(o.outbound, 0) as outbound, coalesce(i.intent, 0) as intent_value
    from prod_rows p full join oc_rows o on o.pkey = p.pkey
    left join oc_intent i on i.pkey = coalesce(p.pkey, o.pkey)
    order by coalesce(o.outbound, 0) desc, coalesce(p.impressions, 0) desc, coalesce(p.views, 0) desc
    limit 30
  ),
  brand_ev as (
    select brand_slug,
           count(*) filter (where event_type = 'product_impression') as impressions,
           count(*) filter (where event_type = 'product_click') as clicks,
           count(*) filter (where event_type = 'product_view') as views
    from prod_all where brand_slug is not null group by brand_slug
  ),
  brand_oc as (select brand_slug, count(*) as outbound from oc where brand_slug is not null group by brand_slug),
  brand_sessions as (
    select brand_slug, count(distinct sid) as n
    from (
      select brand_slug, sid from prod_all where brand_slug is not null and sid is not null
      union
      select brand_slug, session_id from oc where brand_slug is not null and session_id is not null
    ) s group by brand_slug
  ),
  brand_intent as (
    select brand_slug, sum(price) as intent
    from (
      select distinct on (coalesce(session_id, uid, 'unknown'), pkey2) brand_slug, price
      from oc where price is not null and brand_slug is not null
      order by coalesce(session_id, uid, 'unknown'), pkey2, created_at desc
    ) d group by brand_slug
  ),
  brands as (
    select b.brand_slug as brand,
           coalesce(e.impressions, 0) as impressions, coalesce(e.clicks, 0) as clicks, coalesce(e.views, 0) as views,
           coalesce(o.outbound, 0) as outbound, coalesce(s.n, 0) as unique_sessions, coalesce(i.intent, 0) as intent_value
    from (select brand_slug from brand_ev union select brand_slug from brand_oc) b
    left join brand_ev e on e.brand_slug = b.brand_slug
    left join brand_oc o on o.brand_slug = b.brand_slug
    left join brand_sessions s on s.brand_slug = b.brand_slug
    left join brand_intent i on i.brand_slug = b.brand_slug
    order by coalesce(o.outbound, 0) desc, coalesce(e.views, 0) desc
    limit 30
  )
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'title', title, 'brand', brand, 'impressions', impressions, 'clicks', clicks, 'views', views, 'outbound', outbound, 'intentValue', intent_value) order by outbound desc, impressions desc, views desc) from products), '[]'::jsonb),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('brand', brand, 'impressions', impressions, 'clicks', clicks, 'views', views, 'outbound', outbound, 'uniqueSessions', unique_sessions, 'intentValue', intent_value) order by outbound desc, views desc) from brands), '[]'::jsonb)
  );
$$;

revoke all on function public.analytics_catalog_summary(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_catalog_summary(text, date, date, timestamptz, timestamptz, jsonb) to service_role;

-- Refresh every 5 minutes inside this database (pg_cron is present on the production database; without it the
-- feed simply keeps reading live events, which is correct but slower).
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'street-analytics-slim-refresh';
    perform cron.schedule('street-analytics-slim-refresh', '*/5 * * * *', 'select public.analytics_slim_refresh()');
  end if;
end
$cron$;

-- One-time backfill (run once after applying, until it reports caughtUp): select public.analytics_slim_refresh();

notify pgrst, 'reload schema';
