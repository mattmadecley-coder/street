# Data dictionary

Every table in `supabase/migrations/`, one line each. Columns are defined in the migration that creates the table (search the file name for the table); this page says what each table is for. All tables are reached with the service role key only.

A test (`tests/docs-facts.test.ts`) keeps this list equal to the tables the migrations create.

## Catalog
- `brands` independent brands: name, slug, store URL, logo, whether their catalog is synced.
- `products` one row per product: title, price, availability, tags, category fields, classification status and model, whether it is active or hidden.
- `product_images` photos per product, in order.
- `product_variants` sizes, colors and stock per product.
- `catalog_category_summaries` precomputed counts for category filters.
- `catalog_sync_runs` one row per catalog sync run, with results.
- `collections` hand-made and smart collections.
- `collection_products` which products belong to which collection.
- `homepage_feature_schedule` the featured brand scheduled for the homepage.
- `site_settings` simple site-wide settings.
- `classification_worker_state` the lease that stops two classifier workers running at once.
- `classification_run_budget` and `classification_budget_batches` the per-run AI spend budget (one row of counters, plus one row per reservation so retries are charged once).
- `brand_applications` brands that applied through the public form.
- `brand_contacts` contact details for brands.
- `brand_report_emails` brand performance report emails and their send state.

## Analytics
- `site_events` raw event log (page views, searches, filters, impressions).
- `outbound_clicks` clicks out to brand stores.
- `analytics_daily` daily rollup of events.
- `analytics_visitor_day` and `analytics_visitor_day_dim` per-visitor daily facts and their dimensions.
- `analytics_flagged_visitors` visitors flagged as automated traffic.
- `analytics_event_slim` narrow copy of the event types the analytics functions read (no metadata blobs), kept fresh by a 5-minute database job; reads fall back to live events past its watermark.
- `analytics_component_hour` hourly per-visitor counts of component events (errors, beacons) for the Discovery component list.
- `analytics_health_hour` hourly per-visitor counts (events, events without a session, errors, page-load samples, slow loads) for the Tracking health tab; counts only, no paths or metadata.
- `analytics_rollup_state` watermark and last refresh time for each of those two roll-ups.
- `analytics_bot_rules` fingerprint rules that exclude bursts of automated traffic.

## Sales
- `orders` one row per order (source, order number, placed and paid time, gross/discount/shipping/tax, paid/pending/cancelled status, delivery progress, buyer email and address, customer note, Stripe payment, salted customer hash, attribution). Rows flagged test are excluded from every sales number.
- `order_items` line items per order: product, brand, size, quantity, the brand price and the Street price paid.
- `order_refunds` refunds per order: amount, date, reason, Stripe refund.

## Checkout and fulfilment
- `commerce_settings` store-wide selling settings (checkout switch, default markup, return window, support email, tax mode, default shipping). Never public.
- `brand_orders` the part of an order that goes to one brand: status, what Street paid the brand, tracking.
- `order_events` timeline of everything that happened to an order (paid, placed with brand, shipped, refunded, emailed).
- `order_requests` cancel and return requests from buyers, and how each was decided.
- `stripe_events` Stripe webhook events already handled, so a repeat is ignored.
- `customers` buyer accounts (email only, no password).
- `customer_login_codes` one-time sign-in codes emailed to buyers, stored hashed.
- `customer_sessions` signed-in buyer sessions, stored hashed.
- `stock_alerts` "email me when it is back" requests for sold-out items (email, product, size); one restock email each, then marked as sent.

## Admin
- `admin_users` admin accounts (scrypt password hashes).
- `admin_sessions` revocable sign-in sessions.
- `admin_login_attempts` failed sign-in counters per IP and global (the login throttle).
- `admin_api_tokens` hashed personal access tokens for the admin MCP server.
- `admin_state` small key-value store for admin features (for example smart collection rules and their sync stamps).
- `audit_log` append-only record of admin actions.

## Store reviews
- `store_reviews` private genuine store-wide review records, original rating/text, publication consent, source evidence, and status. Only consenting published rows have a field-limited public representation.
- `store_review_photos` private normalized images with specific publication consent, associated review and revocable archive state.
- `store_review_audit` append-only private record of review creation, corrections, redaction, publishing, and removal.

## Email
- `email_contacts` people who gave an email or phone.
- `email_contact_events` events per contact.
- `email_popup_settings` and `email_popup_events` the signup popup and what it did.
- `email_segments` saved audiences (rules over contacts).
- `email_templates` reusable email layouts.
- `email_campaigns` one-off campaigns to a segment.
- `email_campaign_sends` one row per recipient with delivery and engagement.

## Fit Wars
- `fit_wars_campaigns`, `fit_wars_matchups`, `fit_wars_outfits`, `fit_wars_votes`, `fit_wars_sessions`, `fit_wars_events`, `fit_wars_commentaries`, `fit_wars_email_requests` the outfit-voting game and its email signups. See `docs/FIT_WARS.md`.
