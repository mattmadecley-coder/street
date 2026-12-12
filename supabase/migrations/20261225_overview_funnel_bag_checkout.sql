-- "Checked out from StreetBag" on the Overview counted only outbound_clicks rows with source_component 'cart' (the per-line
-- "Buy this item" links). The bag's per-brand "Checkout on <brand>" links go straight to the brand and log a cart_checkout_click
-- event, so those shoppers were missing. bagCheckout is now the distinct likely-human people with either. Function replace only:
-- same signature, same grants, same other fields. Safe to re-run.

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
      and e.event_type in ('product_view', 'add_to_cart', 'cart_checkout_click')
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
    'bagCheckout', (select count(distinct uid) from (select uid from oc where source_component = 'cart' union select uid from ev where event_type = 'cart_checkout_click') x),
    'brandVisit', (select count(distinct uid) from oc where source_component = 'brand_page'),
    'otherOutbound', (select count(distinct uid) from oc where source_component is null or source_component not in ('product_page', 'product_mobile_bar', 'cart', 'brand_page')),
    'shoppers', (select count(distinct uid) from oc)
  );
$$;
revoke all on function public.analytics_overview_funnel(text, date, date, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.analytics_overview_funnel(text, date, date, timestamptz, timestamptz, jsonb) to service_role;
