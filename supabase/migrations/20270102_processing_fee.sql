-- Store the customer-visible processing-fee estimate separately from Stripe's
-- actual post-payment fee, which is recorded in stripe_fee_cents.
alter table public.orders
  add column if not exists processing_fee_cents integer not null default 0;
