-- Street resale checkout: native orders, fulfilment, customers, shipping rules. Additive; safe to re-run.
-- Builds on 20261212_sales_foundation.sql (orders, order_items, order_refunds), so the Sales page keeps working.
-- Conventions for native orders:
--   orders.status is the PAYMENT state (pending -> paid). 'cancelled' is only for an order that was never paid.
--   A paid order that is cancelled or returned stays status 'paid'; its money back is an order_refunds row, so
--   net sales (gross - discounts - returns) stays right. Its journey is orders.fulfillment_status.
--   gross_amount = sum of Street line prices; shipping_amount / tax_amount are dollars; *_cents hold exact cents.
-- All tables are service role only (RLS on, no policies).

alter table public.orders
  add column if not exists order_number text,
  add column if not exists email text,
  add column if not exists ship_to jsonb,
  add column if not exists paid_at timestamptz,
  add column if not exists fulfillment_status text not null default 'awaiting_payment',
  add column if not exists subtotal_cents integer,
  add column if not exists shipping_cents integer,
  add column if not exists tax_cents integer,
  add column if not exists total_cents integer,
  add column if not exists markup_pct numeric(6, 2),
  add column if not exists customer_note text,
  add column if not exists preorder_acknowledged boolean not null default false,
  add column if not exists duties_acknowledged boolean not null default false,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists stripe_livemode boolean not null default false,
  add column if not exists stripe_fee_cents integer,
  add column if not exists customer_id uuid,
  add column if not exists access_token text,
  add column if not exists internal_note text;

alter table public.orders drop constraint if exists orders_fulfillment_status_check;
alter table public.orders add constraint orders_fulfillment_status_check check (fulfillment_status in (
  'awaiting_payment', 'queued', 'partially_placed', 'placed', 'shipped', 'delivered',
  'needs_attention', 'cancelled', 'return_requested', 'returned'));

create unique index if not exists orders_order_number_key on public.orders (order_number) where order_number is not null;
create unique index if not exists orders_payment_intent_key on public.orders (stripe_payment_intent_id) where stripe_payment_intent_id is not null;
create index if not exists orders_fulfillment_idx on public.orders (fulfillment_status, paid_at);
create index if not exists orders_email_idx on public.orders (lower(email));

alter table public.order_items
  add column if not exists variant_external_id text,
  add column if not exists brand_price_cents integer,
  add column if not exists street_price_cents integer,
  add column if not exists source_url text,
  add column if not exists image_url text,
  add column if not exists fulfillment_type text,
  add column if not exists ship_note text,
  add column if not exists customer_note text;

alter table public.order_refunds
  add column if not exists stripe_refund_id text,
  add column if not exists created_by text not null default 'system';
create unique index if not exists order_refunds_stripe_key on public.order_refunds (stripe_refund_id) where stripe_refund_id is not null;

create sequence if not exists public.order_number_seq start 10001;
create or replace function public.next_order_number() returns text language sql volatile as $$
  select 'ST-' || nextval('public.order_number_seq')::text;
$$;
revoke all on function public.next_order_number() from public, anon, authenticated;
grant execute on function public.next_order_number() to service_role;

-- One row per brand in an order: what has to be bought from that brand and how it is going.
create table if not exists public.brand_orders (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  brand_slug text not null,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'queued', 'placed', 'shipped', 'delivered', 'needs_attention', 'cancelled')),
  brand_subtotal_cents integer not null check (brand_subtotal_cents >= 0),
  brand_shipping_cents integer not null default 0 check (brand_shipping_cents >= 0),
  shipping_option_name text,
  actual_cost_cents integer,
  brand_order_number text,
  tracking_number text,
  tracking_carrier text,
  tracking_url text,
  placed_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  placed_by text,
  note text,
  unique (order_id, brand_slug)
);
create index if not exists brand_orders_queue_idx on public.brand_orders (status) where status in ('queued', 'needs_attention');

-- Everything that happened to an order, newest last. Also the audit trail for refunds and manual changes.
create table if not exists public.order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  at timestamptz not null default now(),
  actor text not null default 'system',
  kind text not null,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists order_events_order_idx on public.order_events (order_id, at);

-- Shopper requests to cancel or return a paid order.
create table if not exists public.order_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  kind text not null check (kind in ('cancel', 'return')),
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'completed')),
  reason text,
  items jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  resolution_note text
);
create index if not exists order_requests_open_idx on public.order_requests (status, created_at) where status = 'requested';

-- Stripe webhook deliveries already handled (idempotency).
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

-- Shoppers with an account. Sign-in is by a one-time code sent to the email; no password to remember.
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);
create unique index if not exists customers_email_key on public.customers (lower(email));

create table if not exists public.customer_login_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists customer_login_codes_email_idx on public.customer_login_codes (lower(email), created_at desc);

create table if not exists public.customer_sessions (
  token_hash text primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- Per-brand shipping and resale rules. NULL ship_countries = ships worldwide.
alter table public.brands
  add column if not exists ship_countries text[],
  add column if not exists ship_flat_rate_cents integer check (ship_flat_rate_cents is null or ship_flat_rate_cents >= 0),
  add column if not exists ship_flat_rate_name text,
  add column if not exists ship_from_country text,
  add column if not exists resale_enabled boolean not null default true,
  add column if not exists resale_note text;

do $$
declare t text;
begin
  foreach t in array array['brand_orders', 'order_events', 'order_requests', 'stripe_events', 'customers', 'customer_login_codes', 'customer_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

insert into public.commerce_settings (key, value) values
  ('checkout_enabled', 'true'::jsonb),
  ('return_days', '30'::jsonb),
  ('support_email', '""'::jsonb),
  ('tax_mode', '"off"'::jsonb),
  ('default_shipping_cents', '1500'::jsonb),
  ('default_shipping_name', '"Standard shipping"'::jsonb),
  ('test_mode_banner', 'true'::jsonb)
on conflict (key) do nothing;

comment on table public.brand_orders is 'The part of an order that must be bought from one brand (fulfilment queue). Service role only.';
comment on table public.order_events is 'Order timeline and audit trail. Service role only.';

notify pgrst, 'reload schema';
