-- Deterministic synthetic sales fixtures for the STAGING database only. Not a migration: it lives outside
-- supabase/migrations on purpose, so no migration runner can ever pick it up, and it refuses to run anywhere
-- except a database named street_staging.
--
-- What it does (re-runnable): removes every fixture row (external_id like 'STGFX-%'), then inserts
--   * a test order (is_test = true): always. It must never reach the dashboard numbers; sales_has_live_orders
--     ignores it, so with only this the dashboard stays pre-sale.
--   * "live-looking" orders (is_test = false): only when the session sets  stgfx.live = 'on'  first, e.g.
--       (echo "set stgfx.live = 'on';"; cat staging_sales_fixtures.sql) | psql -d street_staging
--     They exist to prove the switch from pre-sale Estimated / Intent value to order metrics. Remove them again
--     by running the file without the setting. No customer email is stored, only fixed placeholder keys.
-- All timestamps are fixed, so the expected numbers below never change.
--
-- Expected sales_summary('America/New_York', '2026-12-06', '2026-12-12') with the live fixtures loaded and
-- test orders excluded:
--   orders 4, grossSales 430.00, discounts 10.00, returns 40.00 (1 refunded order), netSales 380.00,
--   shipping 29.00, taxes 28.00, totalSales 437.00, averageOrderValue 105.00, units 7,
--   cancelledOrders 1 (value 80.00), newCustomers 2, returningCustomers 1, ordersWithoutCustomer 0,
--   topProducts: Hoodie 300.00 (3 units, 3 orders), Tee 50.00 (2, 1), Cap 40.00 (1, 1), Socks 30.00 (1, 1),
--   topBrands: brand-a 350.00 (5 units, 3 orders), brand-b 70.00 (2 units, 1 order).
-- The live fixtures also add 8 synthetic sessions of storefront events (site_events, session ids stgfx-s1..8; 8 page
-- views, 6 add_to_cart, 5 cart_checkout_click on 2026-12-12 UTC) so conversion, add-to-bag and the checkout funnel
-- can be checked. The dashboard counts only likely-human sessions (the two page-view-only sessions are passive
-- short visits), so it shows Sessions 6, Added to bag 6, Checkouts initiated 5, Orders completed 4, conversion 66.7%,
-- checkout completion 80.0%, abandonment 20.0% (verified live on staging 2026-12-12).
-- With p_include_test = true the 9,999.00 test order is added (orders 5, grossSales 10,429.00).

do $$
begin
  if current_database() <> 'street_staging' then
    raise exception 'staging_sales_fixtures.sql only runs against street_staging (this is %)', current_database();
  end if;
end $$;

begin;

delete from public.orders where external_id like 'STGFX-%';   -- order_items and order_refunds cascade
delete from public.site_events where session_id like 'stgfx-%';
delete from public.analytics_event_slim where sid like 'stgfx-%';

-- Test order (always): never counted.
insert into public.orders (id, external_id, source, brand_slug, placed_at, gross_amount, discount_amount, shipping_amount, tax_amount, status, customer_key, is_test)
values ('00000000-0000-4000-8000-0000000000f8', 'STGFX-T01', 'import', 'brand-a', '2026-12-09T16:00:00Z', 9999.00, 0, 0, 0, 'paid', 'stgfx-test', true);
insert into public.order_items (order_id, product_slug, title, brand_slug, quantity, unit_price)
values ('00000000-0000-4000-8000-0000000000f8', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 9999.00);

do $live$
begin
  if coalesce(current_setting('stgfx.live', true), 'off') <> 'on' then
    raise notice 'live-looking fixtures skipped (set stgfx.live = on to load them)';
    return;
  end if;

  insert into public.orders (id, external_id, source, brand_slug, placed_at, gross_amount, discount_amount, shipping_amount, tax_amount, status, customer_key, is_test)
  values
    ('00000000-0000-4000-8000-000000000001', 'STGFX-001', 'import', 'brand-a', '2026-11-20T17:00:00Z', 120.00, 0, 8.00, 0, 'paid', 'stgfx-cust-a', false),
    ('00000000-0000-4000-8000-000000000002', 'STGFX-002', 'import', 'brand-a', '2026-12-07T15:00:00Z', 160.00, 10.00, 8.00, 12.00, 'paid', 'stgfx-cust-a', false),
    ('00000000-0000-4000-8000-000000000003', 'STGFX-003', 'import', 'brand-a', '2026-12-08T15:00:00Z', 100.00, 0, 8.00, 6.00, 'paid', 'stgfx-cust-b', false),
    ('00000000-0000-4000-8000-000000000004', 'STGFX-004', 'import', 'brand-b', '2026-12-09T15:00:00Z', 70.00, 0, 5.00, 4.00, 'paid', 'stgfx-cust-c', false),
    ('00000000-0000-4000-8000-000000000005', 'STGFX-005', 'import', 'brand-a', '2026-12-10T15:00:00Z', 100.00, 0, 8.00, 6.00, 'paid', 'stgfx-cust-b', false),
    ('00000000-0000-4000-8000-000000000006', 'STGFX-006', 'import', 'brand-a', '2026-12-10T16:00:00Z', 80.00, 0, 0, 0, 'cancelled', 'stgfx-cust-d', false),
    ('00000000-0000-4000-8000-000000000007', 'STGFX-007', 'import', 'brand-a', '2026-12-11T15:00:00Z', 55.00, 0, 0, 0, 'pending', 'stgfx-cust-e', false);

  insert into public.order_items (order_id, product_slug, title, brand_slug, quantity, unit_price, line_discount)
  values
    ('00000000-0000-4000-8000-000000000001', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 120.00, 0),
    ('00000000-0000-4000-8000-000000000002', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 100.00, 0),
    ('00000000-0000-4000-8000-000000000002', 'stgfx-tee', 'Tee', 'brand-a', 2, 30.00, 10.00),
    ('00000000-0000-4000-8000-000000000003', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 100.00, 0),
    ('00000000-0000-4000-8000-000000000004', 'stgfx-cap', 'Cap', 'brand-b', 1, 40.00, 0),
    ('00000000-0000-4000-8000-000000000004', 'stgfx-socks', 'Socks', 'brand-b', 1, 30.00, 0),
    ('00000000-0000-4000-8000-000000000005', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 100.00, 0),
    ('00000000-0000-4000-8000-000000000006', 'stgfx-hoodie', 'Hoodie', 'brand-a', 1, 80.00, 0),
    ('00000000-0000-4000-8000-000000000007', 'stgfx-tee', 'Tee', 'brand-a', 1, 55.00, 0);

  -- A partial refund of order 003, three days after it was placed.
  insert into public.order_refunds (order_id, amount, refunded_at, reason)
  values ('00000000-0000-4000-8000-000000000003', 40.00, '2026-12-11T15:00:00Z', 'fixture: partial refund');

  -- Synthetic storefront traffic so conversion and the checkout funnel have a denominator: 8 sessions,
  -- 6 add-to-bag, 5 checkouts started (the 4 paid orders above complete from those). Timestamps sit after the
  -- roll-up watermark on purpose, so they are read live without needing a roll-up refresh.
  insert into public.site_events (event_type, path, created_at, anonymous_user_id, session_id, event_sequence, source_component, device_type, browser, operating_system, brand_slug, price, metadata)
  select 'page_view', '/', timestamptz '2026-12-12T07:00:00Z' + (s || ' minutes')::interval, 'stgfx-u' || s, 'stgfx-s' || s, 1, 'layout',
         case when s % 2 = 0 then 'mobile' else 'desktop' end, 'Chrome', 'Windows', null, null, '{}'::jsonb
  from generate_series(1, 8) s;
  insert into public.site_events (event_type, path, created_at, anonymous_user_id, session_id, event_sequence, source_component, device_type, browser, operating_system, brand_slug, price, metadata)
  select 'add_to_cart', '/products/stgfx-hoodie', timestamptz '2026-12-12T07:00:00Z' + (s || ' minutes')::interval + interval '30 seconds', 'stgfx-u' || s, 'stgfx-s' || s, 2, 'product_page',
         case when s % 2 = 0 then 'mobile' else 'desktop' end, 'Chrome', 'Windows', 'brand-a', 100.00, jsonb_build_object('subtotal', 100.00)
  from generate_series(1, 6) s;
  insert into public.site_events (event_type, path, created_at, anonymous_user_id, session_id, event_sequence, source_component, device_type, browser, operating_system, brand_slug, price, metadata)
  select 'cart_checkout_click', '/cart', timestamptz '2026-12-12T07:00:00Z' + (s || ' minutes')::interval + interval '60 seconds', 'stgfx-u' || s, 'stgfx-s' || s, 3, 'cart',
         case when s % 2 = 0 then 'mobile' else 'desktop' end, 'Chrome', 'Windows', 'brand-a', null, jsonb_build_object('subtotal', 100.00, 'itemCount', 1, 'transfersCart', true)
  from generate_series(1, 5) s;
end
$live$;

commit;
