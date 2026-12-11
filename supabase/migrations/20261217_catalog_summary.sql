-- Products & brands tab in SQL instead of up to 50,000 raw events held in memory.
--
-- Why: the tab ranked the top 30 products and top 30 brands from a capped, newest-first raw read, so multi-day ranges
-- showed "totals may be low". This function answers the same questions for likely-human visitors with date-bounded
-- queries (date and event type first, then the human filter, which is the fast order). It mirrors productPerformance
-- and brandPerformance in lib/analytics-tab-calcs.ts. Pre-sale intent only (impressions, clicks, views, outbound
-- hand-offs, intent value); real-order metrics stay in the sales tables. Safe to apply more than once. Service role only.
--
-- Speed: the product events are scattered across about 190 MB of site_events heap pages, so a cold 30-day run took
-- 57 s and a warm 90-day run 7 s, while every API call is cancelled at 8 s (the role's statement_timeout; a
-- statement_timeout set on a function does NOT override it). The partial covering index below holds exactly the columns
-- this query reads, so Postgres answers it from a small index instead of the table. The key and title are cut to 300
-- characters in both the index and the query so an unusually long value can never make an insert fail.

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
set statement_timeout = '30s'
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  prod_raw as materialized (
    select e.anonymous_user_id as uid, e.session_id as sid, e.event_type, e.brand_slug,
           left(coalesce(case when jsonb_typeof(e.metadata -> 'productSlug') = 'string' then e.metadata ->> 'productSlug' end,
                         substring(e.path from '^/products/([^/?]+)'), e.product_id::text), 300) as pkey,
           left(case when jsonb_typeof(e.metadata -> 'productTitle') = 'string' then e.metadata ->> 'productTitle' end, 300) as ptitle
    from public.site_events e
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

-- Run this statement on its own (outside a transaction): CREATE INDEX CONCURRENTLY does not block event inserts.
create index concurrently if not exists site_events_product_events_cover_idx
on public.site_events (
  created_at, anonymous_user_id, session_id, event_type, brand_slug,
  (left(coalesce(case when jsonb_typeof(metadata -> 'productSlug') = 'string' then metadata ->> 'productSlug' end,
                  substring(path from '^/products/([^/?]+)'), product_id::text), 300)),
  (left(case when jsonb_typeof(metadata -> 'productTitle') = 'string' then metadata ->> 'productTitle' end, 300))
)
where excluded is false and event_type in ('product_impression', 'product_click', 'product_view');
