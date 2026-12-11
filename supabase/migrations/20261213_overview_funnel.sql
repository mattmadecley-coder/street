-- Overview shopper funnel in SQL instead of from up to 50,000 raw events held in memory.
--
-- Why: on multi-day ranges the Overview tab loaded raw events newest-first (capped at 50,000 rows) just to count
-- "distinct people who reached each step". With the cap, older days were silently missing. This function counts the
-- same people with date-bounded queries over only the two event types it needs. Safe to apply more than once.
-- Service role only.

create or replace function public.analytics_overview_funnel(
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
  -- Date and event type first, then the human filter: the other order walks a per-visitor index and is slow.
  ev_raw as materialized (
    select e.anonymous_user_id as uid, e.event_type
    from public.site_events e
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
