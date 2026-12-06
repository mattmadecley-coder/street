-- Indexes for the admin dashboard's live analytics and count queries.
-- These queries all exclude flagged rows and sort/filter by created_at; the
-- partial indexes keep the hot path small while leaving raw history intact.

create index if not exists site_events_admin_live_created_idx
  on public.site_events (created_at desc)
  where excluded = false;

create index if not exists site_events_admin_live_type_created_idx
  on public.site_events (event_type, created_at desc)
  where excluded = false;

create index if not exists outbound_clicks_admin_live_created_idx
  on public.outbound_clicks (created_at desc)
  where excluded = false;

create index if not exists products_admin_active_status_idx
  on public.products (classification_status, is_active)
  where is_active = true;

create index if not exists products_admin_fallback_idx
  on public.products (classification_model, classification_status, is_active)
  where is_active = true;

create index if not exists catalog_sync_runs_started_idx
  on public.catalog_sync_runs (started_at desc);
