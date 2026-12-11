-- Sales-ready foundation: orders, order lines and refunds, plus one SQL function that returns the sales
-- metrics (gross / net sales, orders, average order value, refunds, cancellations, new vs returning
-- customers, product performance, daily trend) for a date range.
--
-- Today Street has no order data: shoppers check out on each brand's own site, so Street only sees
-- "checkout started" clicks. These tables are where real orders will be recorded when they exist (a future
-- native checkout, brand-reported orders, or an import). Nothing writes to them yet and no public endpoint
-- is added: they are service role only. Every order carries is_test, and the metrics function leaves test
-- orders out unless asked, so seeded or test rows can never reach the live numbers.
--
-- Definitions (also shown on the Sales page):
--   gross sales   = sum of line prices x quantity, before discounts and refunds
--   discounts     = order-level and line discounts
--   returns       = refunds, counted on the day they were refunded
--   net sales     = gross sales - discounts - returns
--   total sales   = net sales + shipping + taxes
--   orders        = orders that were paid (not cancelled, not still pending)
--   average order = (gross sales - discounts) / orders
-- Safe to apply more than once. Staging has its own database, so applying it there is separate.

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  external_id text not null,
  source text not null default 'manual' check (source in ('native', 'brand_report', 'import', 'manual')),
  brand_slug text,
  placed_at timestamptz not null,
  currency text not null default 'USD',
  gross_amount numeric(12, 2) not null check (gross_amount >= 0),
  discount_amount numeric(12, 2) not null default 0 check (discount_amount >= 0),
  shipping_amount numeric(12, 2) not null default 0 check (shipping_amount >= 0),
  tax_amount numeric(12, 2) not null default 0 check (tax_amount >= 0),
  status text not null default 'paid' check (status in ('pending', 'paid', 'cancelled')),
  cancelled_at timestamptz,
  -- Salted hash of the customer's email (never the email itself); used only to tell new from returning.
  customer_key text,
  -- Link back to the shopper's browsing so conversion and attribution can be measured.
  anonymous_user_id text,
  session_id text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  unique (source, external_id)
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id text,
  product_slug text,
  title text not null default '',
  brand_slug text,
  variant_label text,
  quantity integer not null default 1 check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  line_discount numeric(12, 2) not null default 0 check (line_discount >= 0)
);

create table if not exists public.order_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  refunded_at timestamptz not null,
  reason text
);

create index if not exists orders_placed_idx on public.orders (placed_at) where not is_test;
create index if not exists orders_customer_idx on public.orders (customer_key, placed_at) where customer_key is not null;
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_refunds_time_idx on public.order_refunds (refunded_at);

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_refunds enable row level security;
revoke all on table public.orders, public.order_items, public.order_refunds from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.orders, public.order_items, public.order_refunds to service_role;

comment on table public.orders is 'Real orders (is_test = false) and test orders. Service role only. See 20261212_sales_foundation.sql for definitions.';

-- True once any real (non-test) order exists. The admin uses it to switch from pre-sale estimates to sales.
create or replace function public.sales_has_live_orders() returns boolean
language sql stable security invoker set search_path = public
as $$ select exists (select 1 from public.orders where not is_test and status <> 'cancelled'); $$;

revoke all on function public.sales_has_live_orders() from public, anon, authenticated;
grant execute on function public.sales_has_live_orders() to service_role;

-- Sales metrics for the local days [p_from, p_to] in p_tz. Test orders are excluded unless p_include_test.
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
    'topProducts', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'title', title, 'brand', brand, 'units', units, 'orders', orders, 'revenue', revenue) order by revenue desc, units desc, key) from top), '[]'::jsonb)
  );
$$;

revoke all on function public.sales_summary(text, date, date, boolean) from public, anon, authenticated;
grant execute on function public.sales_summary(text, date, date, boolean) to service_role;

notify pgrst, 'reload schema';
