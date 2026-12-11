-- Discovery & search tab in SQL instead of up to 50,000 raw events held in memory.
--
-- Why: the Discovery tab loaded raw events newest-first (capped at 50,000 rows) to rank searches, zero-result
-- searches, categories, sources of clicks, sorts, filters and product performance. On 30 days it took about 35 s and
-- showed "totals may be low". This function answers the same questions for likely-human visitors with date-bounded
-- queries (date and event type first, then the human filter, which is the fast order). Safe to apply more than once.
-- Service role only.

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
set statement_timeout = '30s'
as $$
  with h as materialized (
    select vid from public.analytics_human_visitors(p_tz, p_from, p_to, p_extra)
  ),
  -- Searches, category views, filters and sorts: small event types, narrow columns.
  small_raw as materialized (
    select e.anonymous_user_id as uid, e.session_id as sid, e.event_type, lower(btrim(e.query)) as q, e.results_count,
           coalesce(e.street_category, e.street_group) as category,
           case when e.event_type = 'sort_changed' and jsonb_typeof(e.metadata -> 'sort') = 'string' then e.metadata ->> 'sort' end as sort_key,
           e.metadata
    from public.site_events e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('search', 'category_view', 'product_view', 'filter_applied', 'sort_changed')
  ),
  small as (select r.* from small_raw r join h on h.vid = r.uid),
  -- Product impressions are the biggest event type; keep only the product key.
  prod_raw as materialized (
    select e.anonymous_user_id as uid, e.event_type, e.brand_slug,
           coalesce(case when jsonb_typeof(e.metadata -> 'productSlug') = 'string' then e.metadata ->> 'productSlug' end,
                    substring(e.path from '^/products/([^/?]+)'), e.product_id::text) as pkey,
           case when jsonb_typeof(e.metadata -> 'productTitle') = 'string' then e.metadata ->> 'productTitle' end as ptitle
    from public.site_events e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false
      and e.event_type in ('product_impression', 'product_click', 'product_view')
  ),
  prod as (select r.* from prod_raw r join h on h.vid = r.uid where r.pkey is not null),
  comp_raw as materialized (
    select e.anonymous_user_id as uid, e.source_component as comp, count(*) as n
    from public.site_events e
    where e.created_at >= p_start and e.created_at < p_end and e.excluded is false and e.source_component is not null
    group by e.anonymous_user_id, e.source_component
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
    select kv.key || ': ' || (kv.value #>> '{}') as label, count(*) as n
    from small, lateral jsonb_each(small.metadata) kv
    where small.event_type = 'filter_applied' and small.metadata is not null and jsonb_typeof(small.metadata) = 'object'
      and jsonb_typeof(kv.value) in ('string', 'number')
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
