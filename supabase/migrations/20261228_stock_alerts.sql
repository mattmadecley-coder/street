-- "Notify me when it is back": one row per shopper, product and size. Additive; safe to re-run.
-- variant_key is '' when the shopper wants the whole product (no sizes, or sold out entirely).
-- Service role only (RLS on, no policies).

create table if not exists public.stock_alerts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  variant_key text not null default '',
  email text not null,
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  constraint stock_alerts_email_lower check (email = lower(email)),
  constraint stock_alerts_unique unique (product_id, variant_key, email)
);

create index if not exists stock_alerts_pending_idx on public.stock_alerts (created_at) where notified_at is null;

alter table public.stock_alerts enable row level security;
