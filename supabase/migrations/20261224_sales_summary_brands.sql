-- Sales by brand: adds topBrands (units, orders and net revenue per brand, top 10) to sales_summary so brand performance sits beside product performance.
-- Function body only (create or replace); no table or data changes. Test orders stay excluded unless p_include_test. Safe to apply more than once.

create or replace function public.sales_summary(
  p_tz text,
  p_from date,
  p_to date,
  p_include_test boolean default false
) returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with bounds as (
    select (p_from::timestamp at time zone p_tz) as t0, ((p_to + 1)::timestamp at time zone p_tz) as t1
  ),
  scoped as (
    select o.* from public.orders o where (p_include_test or not o.is_test)
  ),
  paid as (
    select s.* from scoped s, bounds b where s.status = 'paid' and s.placed_at >= b.t0 and s.placed_at < b.t1
  ),
  cancelled as (
    select s.* from scoped s, bounds b where s.status = 'cancelled' and s.placed_at >= b.t0 and s.placed_at < b.t1
  ),
  refunds as (
    select r.*, s.id as oid from public.order_refunds r join scoped s on s.id = r.order_id, bounds b
    where r.refunded_at >= b.t0 and r.refunded_at < b.t1
  ),
  items as (
    select i.*, p.placed_at from public.order_items i join paid p on p.id = i.order_id
  ),
  cust as (
    select p.customer_key,
      exists (select 1 from scoped e, bounds b where e.customer_key = p.customer_key and e.status = 'paid' and e.placed_at < b.t0) as is_returning
    from paid p where p.customer_key is not null group by p.customer_key
  ),
  per_day as (
    select (p.placed_at at time zone p_tz)::date as day, count(*) as orders, sum(p.gross_amount) as gross, sum(p.discount_amount) as discounts
    from paid p group by 1
  ),
  refund_day as (
    select (r.refunded_at at time zone p_tz)::date as day, sum(r.amount) as returns from refunds r group by 1
  ),
  trend as (
    select coalesce(d.day, f.day) as day, coalesce(d.orders, 0) as orders, coalesce(d.gross, 0) as gross,
      coalesce(d.discounts, 0) as discounts, coalesce(f.returns, 0) as returns
    from per_day d full join refund_day f on f.day = d.day
  ),
  top as (
    select coalesce(nullif(i.product_slug, ''), i.title) as key, max(i.title) as title, max(i.brand_slug) as brand,
      sum(i.quantity) as units, count(distinct i.order_id) as orders,
      sum(i.unit_price * i.quantity - i.line_discount) as revenue
    from items i group by 1 order by revenue desc, units desc, key limit 10
  ),
  brands as (
    select coalesce(nullif(i.brand_slug, ''), 'unknown') as brand, sum(i.quantity) as units, count(distinct i.order_id) as orders,
      sum(i.unit_price * i.quantity - i.line_discount) as revenue
    from items i group by 1 order by revenue desc, units desc, brand limit 10
  ),
  tot as (
    select count(*) as orders,
      coalesce(sum(gross_amount), 0) as gross, coalesce(sum(discount_amount), 0) as discounts,
      coalesce(sum(shipping_amount), 0) as shipping, coalesce(sum(tax_amount), 0) as taxes
    from paid
  ),
  ret as (select coalesce(sum(amount), 0) as returns, count(distinct oid) as orders from refunds),
  units as (select coalesce(sum(quantity), 0) as units from items)
  select jsonb_build_object(
    'orders', (select orders from tot),
    'grossSales', (select gross from tot),
    'discounts', (select discounts from tot),
    'returns', (select returns from ret),
    'netSales', (select gross - discounts from tot) - (select returns from ret),
    'shipping', (select shipping from tot),
    'taxes', (select taxes from tot),
    'totalSales', (select gross - discounts + shipping + taxes from tot) - (select returns from ret),
    'averageOrderValue', (select case when orders > 0 then round((gross - discounts) / orders, 2) else 0 end from tot),
    'units', (select units from units),
    'cancelledOrders', (select count(*) from cancelled),
    'cancelledValue', coalesce((select sum(gross_amount - discount_amount) from cancelled), 0),
    'refundedOrders', (select orders from ret),
    'newCustomers', (select count(*) from cust where not is_returning),
    'returningCustomers', (select count(*) from cust where is_returning),
    'ordersWithoutCustomer', (select count(*) from paid where customer_key is null),
    'testOrdersIncluded', p_include_test,
    'trend', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'orders', orders, 'gross', gross, 'discounts', discounts, 'returns', returns, 'net', gross - discounts - returns) order by day) from trend), '[]'::jsonb),
    'topBrands', coalesce((select jsonb_agg(jsonb_build_object('brand', brand, 'units', units, 'orders', orders, 'revenue', revenue) order by revenue desc, units desc, brand) from brands), '[]'::jsonb),
    'topProducts', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'title', title, 'brand', brand, 'units', units, 'orders', orders, 'revenue', revenue) order by revenue desc, units desc, key) from top), '[]'::jsonb)
  );
$$;

revoke all on function public.sales_summary(text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.sales_summary(text, date, date, boolean) to service_role;

notify pgrst, 'reload schema';
