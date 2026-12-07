-- Street resale checkout (Phase 5). Apply to street_staging first; production only after sign-off.
-- All three tables are service-role only (RLS on, no policies), like email_contacts.

create table if not exists public.orders (
  id uuid primary key,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending','paid','partially_placed','placed','shipped','delivered','needs_attention','refunded','cancelled')),
  email text not null,
  ship_to jsonb not null,
  currency text not null default 'usd',
  subtotal_cents integer not null check (subtotal_cents >= 0),
  shipping_cents integer not null check (shipping_cents >= 0),
  tax_cents integer,
  total_cents integer,
  markup_pct numeric(6,2) not null,
  preorder_acknowledged boolean not null default false,
  stripe_session_id text unique,
  stripe_payment_intent_id text,
  stripe_livemode boolean not null default false
);

create table if not exists public.brand_orders (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  brand_slug text not null,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment','queued','placed','shipped','delivered','needs_attention','cancelled')),
  brand_subtotal_cents integer not null check (brand_subtotal_cents >= 0),
  brand_shipping_cents integer not null check (brand_shipping_cents >= 0),
  shipping_option_name text,
  brand_order_number text,
  tracking_number text,
  tracking_url text,
  placed_at timestamptz,
  note text,
  unique (order_id, brand_slug)
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  brand_slug text not null,
  product_id uuid,
  variant_external_id text not null,
  title text not null,
  variant_label text,
  quantity integer not null check (quantity between 1 and 20),
  -- What the brand charges us vs what the shopper paid, captured at purchase time so margin is auditable.
  brand_price_cents integer not null check (brand_price_cents >= 0),
  street_price_cents integer not null check (street_price_cents >= 0),
  source_url text,
  fulfillment_type text,
  ship_note text
);

create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists brand_orders_queue_idx on public.brand_orders (status) where status in ('queued','needs_attention');

alter table public.orders enable row level security;
alter table public.brand_orders enable row level security;
alter table public.order_items enable row level security;
