-- Bag & checkout tab in SQL instead of up to 50,000 raw events held in memory.
--
-- Why: the tab loaded raw events newest-first (capped at 50,000 rows) to count bag adds, blocked adds, checkout clicks,
-- checkout shoppers and sessions, the checkout intent value (bag subtotal at click, once per session and brand) and the
-- by-brand tables. On 30 days it took about 14 s and showed "totals may be low". This function answers the same
-- questions for likely-human visitors with date-bounded queries (date and event type first, then the human filter).
-- These are pre-sale intent measures; real-order metrics live in sales_summary and are not touched here.
-- Safe to apply more than once. Service role only.

create or replace function public.analytics_commerce_summary(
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
  bag_raw as materialized (
    select e.anonymous_user_id as uid, e.session_id as sid, e.event_type, e.brand_slug, e.created_at,
           case when jsonb_typeof(e.metadata -> 'subtotal') = 'number' then (e.metadata ->> 'subtotal')::numeric end as subtotal
    from public.site_events e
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
