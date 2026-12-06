-- Additional daily fields for the fast admin Overview. Raw events remain the
-- source of truth for drill-down tabs.
alter table public.analytics_daily
  add column if not exists engaged_sessions integer not null default 0,
  add column if not exists engaged_visitors integer not null default 0,
  add column if not exists page_views integer not null default 0,
  add column if not exists product_views integer not null default 0,
  add column if not exists product_clicks integer not null default 0,
  add column if not exists impressions integer not null default 0,
  add column if not exists searches integer not null default 0,
  add column if not exists zero_result_searches integer not null default 0,
  add column if not exists bag_adds integer not null default 0,
  add column if not exists outbound_shoppers integer not null default 0,
  add column if not exists high_intent_clicks integer not null default 0,
  add column if not exists raw_outbound_clicks integer not null default 0,
  add column if not exists bounce_rate numeric(8, 6),
  add column if not exists estimated_value numeric(12, 2) not null default 0,
  add column if not exists rollup_version integer not null default 0;
