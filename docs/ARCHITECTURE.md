# Street architecture

## Shape

```
 shopper / admin browser
        |
   Cloudflare (DNS, CDN)
        |
   Coolify on a Netcup VPS
     +-- Next.js app (one container, node server.js, port 3000)
     +-- Supabase: Postgres + PostgREST (the app calls it over HTTP)
        ^
 GitHub Actions: cron.yml -> /api/cron/*, uptime.yml -> /api/health,
                 db-backup.yml, db-restore-drill.yml
 External: Resend (email), OpenRouter (AI classifier), QStash (queue), brand Shopify stores (catalog source)
```

## Code map

- `app/` Next.js App Router. Public pages: `catalog`, `brands`, `products`, `collections`, `f` (Fit Wars), `saved`, `cart`, `returns`, `privacy`, `terms`, `sitemap.xml`. Admin: `app/admin/**` (every route needs a session: `proxy.ts` is the first gate and `lib/admin-guard.ts` re-checks on every page and action). Endpoints: `app/api/**` (`cron/*` guarded by the cron secret, `health`, `email/*`, `mcp`, `out` for outbound click tracking, `qstash`, `webhooks`).
- `lib/` all logic and data access. `lib/supabase-rest.ts` is the only database client (PostgREST over `fetch`). Read helpers there: `supabaseRest`, `supabaseRestPage` (returns rows plus a total from `Content-Range`), `supabaseRestAll` (pages through results because PostgREST returns at most 1,000 rows per request).
- `supabase/migrations/` the schema, applied by hand in file order.
- `tests/` Node's built-in runner (`npm test`); `tests/fakes/supabase-rest.ts` is an in-memory stand-in for the database used by most tests.
- `docs/` human documentation.

## How data flows

- **Catalog:** the daily sync (`/api/cron/catalog`) reads each brand's public Shopify-style `products.json`, writes `products`, `product_images`, `product_variants`, and records a row in `catalog_sync_runs`. New products are `pending` until the classifier (`/api/cron/classify`, batches of 8, chained until the queue is empty) assigns a category, or a placeholder when the AI is unreachable. Every batch first reserves units from the database-backed per-run budget (`lib/classification-budget.ts`); no budget, no AI call.
- **Public pages** are cached (hourly) and revalidated when a sync or admin edit writes data.
- **Analytics:** browsers post to `site_events` and `outbound_clicks`; daily rollups land in the `analytics_*` tables; admin pages read both.
- **Email:** contacts and campaigns live in `email_*` tables; sending is `/api/cron/email-send`; delivery events come back through the Resend webhook.

## Rules the code relies on

- Reads that fail must show "unavailable", never zero. The helpers return a `failed` flag; pages show a banner.
- Anything fed from a form and placed in a PostgREST filter goes through `lib/postgrest-filter.ts` or a UUID check.
- PostgREST returns at most 1,000 rows per request; use the paged helpers and count-only requests (`supabaseRestPage` with a one-row range) for totals.

## One instance only

The app is written to run as a single container. These live in process memory and reset on restart or deploy, and are not shared between processes:

- `lib/email-marketing.ts` request throttle for public email, phone and brand-application endpoints (`rateLimited`)
- `lib/bot-guard.ts` per-session burst counters
- `lib/one-time-secrets.ts` secrets shown once (lost on restart)
- small TTL caches: `lib/analytics-range.ts`, `lib/admin-users.ts`, `lib/admin-timezone.ts`, `lib/analytics.ts`, `lib/catalog-page.ts`, and the shared alert-summary cache (`lib/shared-result.ts`)

The admin login throttle is the exception: it is stored in the database (`admin_login_attempts`), and it fails open when the database is unreachable. Before running more than one app container, move the in-memory throttle and the one-time secrets to the database or a shared store.
