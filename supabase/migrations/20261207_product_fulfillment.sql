-- Fulfillment / shipping-time info per product (resale checkout, Phase 2).
-- Written by lib/fulfillment.ts during catalog sync. Windows are BUSINESS days.
-- Apply to street_staging first. NOT yet written by the sync code: wire the columns into the
-- product upsert only after this migration has run on the target database, or the sync will fail.
alter table public.products
  add column if not exists fulfillment_type text
    check (fulfillment_type in ('in_stock','preorder','made_to_order','sold_out','unknown')),
  add column if not exists ship_days_min integer check (ship_days_min is null or ship_days_min >= 0),
  add column if not exists ship_days_max integer check (ship_days_max is null or ship_days_max >= 0),
  add column if not exists ship_date_text text,
  add column if not exists ship_note text,
  add column if not exists ship_window_source text,
  add column if not exists ship_confidence text check (ship_confidence in ('high','medium','low')),
  add column if not exists ship_needs_review boolean not null default false,
  add column if not exists ship_manual_override boolean not null default false;

comment on column public.products.ship_manual_override is
  'When true, catalog sync must not overwrite the ship_* columns (an admin set them by hand).';

alter table public.brands
  add column if not exists ship_days_min integer check (ship_days_min is null or ship_days_min >= 0),
  add column if not exists ship_days_max integer check (ship_days_max is null or ship_days_max >= 0),
  add column if not exists shipping_policy_url text,
  add column if not exists shipping_policy_checked_at timestamptz;

comment on column public.brands.ship_days_min is
  'Brand-wide handling/transit default (business days) read from its shipping policy page; used when a product states nothing.';

create index if not exists products_ship_needs_review_idx
  on public.products (brand_id) where ship_needs_review;
