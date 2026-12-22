# Street admin: how it works and how to run it

This is the guide for anyone who works on, or relies on, the admin at `/admin`.
It covers what each part does, what has to be switched on in the database, how to
roll changes out safely, and what to do when something goes wrong.

## The pieces

| Area | Where | What it does |
|---|---|---|
| Shell | `components/admin/admin-chrome.tsx` | Sidebar, top bar, quick find (`Ctrl+K`), toasts, light/dark theme |
| Design tokens | `app/admin/admin-ui.css` | Colors, sizes and shared components. Light and dark both pass WCAG AA (tested) |
| Date range | `lib/date-range.ts`, `components/admin/date-range-picker.tsx` | Today / Yesterday / Last 7 / 30 / 90 / Month to date / Last month / Year to date / Custom, with comparison |
| Metrics | `lib/analytics-metrics.ts`, `lib/analytics-glossary.ts` | One definition of every number. The Definitions page lists them in plain words |
| Alerts | `lib/admin-alert-rules.ts`, `lib/admin-alerts.ts` | Rules, editable thresholds, acknowledge and snooze |
| Accounts | `lib/admin-guard.ts`, `lib/admin-users.ts`, `lib/admin-permissions.ts` | Personal logins, roles, two-step sign-in, revocable sessions |
| Audit log | `lib/audit.ts`, `/admin/activity` | Who did what and when. Append-only |
| Trash | `lib/trash.ts` | Deleting a product hides it and keeps it recoverable |
| Saved views | `lib/saved-filters.ts`, `/admin/products` | Name a set of product filters (brand, status, group, availability, price) and reopen it in one click |
| Smart collections | `lib/smart-collections.ts`, `lib/product-criteria.ts` | A collection can fill itself from rules (brands, category, tags, price, availability, newness, markdowns). Synced when saved and every morning |
| Email segments | `lib/email-segments-core.ts`, `/admin/email/segments` | Saved rules over customers (signup date, opens, clicks, tags, source, phone). Live audience count. Only subscribed people are ever counted as emailable |
| Email templates | `lib/email-blocks.ts`, `/admin/email/templates` | Block-based email layouts (header, text, image, button, image+text, product grid) with drag-and-drop editor, live preview and starter templates. The unsubscribe footer is always added |
| Email campaigns | `lib/email-send.ts`, `lib/email-campaigns.ts`, `/admin/email/campaigns` | One-off sends to a segment: test send, send now or schedule, per-recipient results (delivered, opened, clicked, bounced, unsubscribed). Sent from `mail.streetdotcom.com` through Resend with one-click unsubscribe headers |
| AI access (MCP) | `lib/mcp/`, `lib/mcp-tokens.ts`, `/api/mcp`, Your account → AI access | Lets Claude, ChatGPT and other MCP clients build segments, templates and campaign drafts as the person who made the token. Draft-only unless the token was created with sending enabled |
| Bot-burst filter | `supabase/migrations/20261021_bot_burst_rules.sql`, `lib/bot-guard.ts`, `/admin/analytics/flagged` | Spots crawler bursts that look like thousands of visitors and leaves them out of analytics. Rows are kept; rules can be released |
| Daily roll-ups | `lib/analytics-daily.ts`, `/api/cron/daily` | One row per day of headline numbers, so long ranges keep a complete day-by-day chart |

## Rules that keep the numbers trustworthy

- Home, Analytics, Compare and Alerts all use the same code, so they agree.
- A day runs midnight to midnight in the **reporting time zone** (Settings, default Eastern).
- "Today" is compared with yesterday **up to the same time**. A range that includes today is compared with an equally long slice of the earlier period.
- Repeat clicks by the same visitor on the same thing within 30 minutes count once.
- "No prior data" is shown instead of a made-up +100% when there is nothing to compare with.
- The raw-event loader holds at most 50,000 rows. If a range is bigger, a yellow banner says the oldest events were left out. The day-by-day chart then fills those older days from the daily roll-ups (once the roll-up migration is applied and the daily job has run). Range totals such as unique visitors are still computed from loaded events, so use a shorter range for exact totals.

## Database changes (migrations)

| File | Adds | Switches on |
|---|---|---|
| `supabase/migrations/20261014_admin_state.sql` | `admin_state` table (service role only) | Editable alert thresholds, acknowledge/snooze, chart notes, alert digest memory, brand permission records, homepage history |
| `supabase/migrations/20261015_admin_accounts.sql` | `admin_users`, `admin_sessions`, `audit_log`; `deleted_at` on products and brands | Personal accounts, activity log, product trash |
| `supabase/migrations/20261016_analytics_daily.sql` | `analytics_daily` (service role only) | Daily roll-ups. Applied to production 2026-10-13 |
| `supabase/migrations/20261017_email_platform.sql` | `email_segments`, `email_templates` (service role only) | Email segments and templates. Applied to production 2026-10-13 |
| `supabase/migrations/20261018_email_campaigns.sql` | `email_campaigns`, `email_campaign_sends` (service role only) | Email campaigns. Applied to staging; production pending sign-off |
| `supabase/migrations/20261019_admin_api_tokens.sql` | `admin_api_tokens` (service role only) | AI access tokens. Applied to staging; production pending sign-off |

**Applied on 2026-10-13**, first to a staging database, then to production. Both are safe to run again.
The admin degrades gracefully if a table is missing: each feature shows a "switches on after the migration" note.

- **Staging database:** `street_staging`, a second database inside the same Postgres container on the VPS (no extra containers, so no extra memory). It holds a copy of production data from 2026-10-13, and the Coolify staging app at `staging.streetdotcom.com` is deployed against it. To test a future migration: restore a fresh `pg_dump` of `public` into it, apply the migration there, and check before touching production.
- **Backups:** `/root/backups/` on the VPS holds `pg_dump -Fc` backups of the `public` schema. Manual, pre-migration dumps (`street-public-*.dump`, `pre-prod-*.dump`) still land here as before — restore one with `pg_restore --clean --no-owner -d postgres <file>` from inside the Postgres container. On top of that, `street-auto-*.dump` files are taken nightly and rotated automatically by `.github/workflows/db-backup.yml` (`scripts/db-backup.sh`), which also pulls a copy off the VPS onto a GitHub Actions artifact (35-day retention) — so a dead VPS disk doesn't also mean no backups. `.github/workflows/db-restore-drill.yml` (`scripts/db-restore-drill.sh`) runs weekly, restoring the latest dump into a disposable throwaway container and checking that `products`/`brands`/`site_events` came back with rows, so "the backup exists" and "the backup actually restores" are both checked continuously rather than assumed. Both workflows need `VPS_SSH_KEY`/`VPS_HOST`/`VPS_SSH_USER` added as repo secrets before they'll run — see the comments at the top of each workflow file.
- **Lesson:** Supabase gives every new table broad default permissions (including to the service role), so migrations must `revoke all` from every role first and then grant back only what is needed. This is what keeps the audit log append-only.

### Switching to personal accounts

1. Sign in with the shared password and open **Team**.
2. Create the first owner account (your name, email and a 12+ character password). The shared password stops working at that moment.
3. Sign in with the new account. Two-step sign-in is optional and can be enabled from the account page.
4. Add other people from Team (a temporary password is shown once). Check each role sees only what it should.
5. Optional safety net for the first day: set `ADMIN_ALLOW_LEGACY_LOGIN=true` in Coolify so the shared password still works at `/admin/login?mode=legacy`. Remove it afterwards.

## Customer email: how sending works

- Sender: `mail.streetdotcom.com` in Resend (DNS records live in Cloudflare, all verified). Brand outreach keeps using the main domain, so the two reputations stay separate.
- Who is emailed: only people whose status is *subscribed*, matching the campaign's segment. Everyone is re-checked just before their email goes out, so someone who unsubscribes mid-send is skipped.
- Daily limit (Email settings, default 300 per rolling 24 hours): a new sending domain has no reputation, so raise it gradually. A campaign bigger than the limit continues automatically the next day.
- The job `/api/cron/email-send` (every 10 minutes from GitHub Actions) starts scheduled campaigns and keeps sends moving. "Send now" starts immediately in the background.
- Required in every email: the mailing address (`BRAND_REPORTS_MAILING_ADDRESS`) and an unsubscribe link. Sending is blocked without the address.
- Results come from the Resend webhook (delivered, opened, clicked, bounced, spam complaint). Open counts are inflated by Apple Mail privacy features, so treat clicks as the more honest signal.

## AI access (MCP)

The admin has an MCP server at `https://streetdotcom.com/api/mcp` so an AI assistant can do email work for you.

- **Tokens:** each person creates their own in *Your account → AI access* (needs their password). The token is shown once; only a hash is stored. It expires (default 90 days) and can be revoked at any time.
- **Same limits as the person:** a token can never do more than its owner's role. An analyst's token is read-only.
- **Draft-only by default:** assistants can create segments, templates and campaign *drafts*, preview them, and send a test to the token owner. Scheduling or sending to customers needs a token created with *Allow sending*, a role that can send, and an exact audience-size confirmation on every send. There are no delete tools.
- **Everything is audited:** the Activity log records `owner@… via MCP token “name”` for every change.
- **Connecting:** Claude Code and Claude Desktop use the token directly (the account page shows the exact command). claude.ai and ChatGPT web connectors need a sign-in flow (OAuth), which is the next piece to build.
- **Tools:** `email_guide` (call first), `email_overview`, segments (`list/get/preview/create/update`), templates (`list/get/preview/create/update/duplicate`), `search_products`, `list_brands`, campaigns (`list/get/create_campaign_draft/update_campaign_draft/send_test_email`) and, only for send-enabled tokens, `schedule_campaign`, `send_campaign`, `cancel_campaign`.

## Crawler bursts

Some crawlers run real browsers, rotate their identities and arrive as thousands of one-page "visitors" (2,383 on 2026-10-14, all reporting the Asia/Shanghai time zone and a 1280px screen). A database function, `detect_bot_bursts`, runs every ten minutes from `/api/cron/frequent`. It acts only when one time-zone + screen-width fingerprint is at least 100 visitors in about 90 minutes, at least half of all traffic, mostly without a referrer, desktop-only, across 3 or more browser identities, and nearly unseen in the previous week. It then records a rule, marks matching rows `excluded` (never deleted) and excludes matching new rows on insert. Rules expire after 30 days. The Flagged visitors page lists them with "Count them again" and "Exclude again".

## Roles

| Role | Can do |
|---|---|
| Owner | Everything, including the team and permanent deletion |
| Admin | Everything except the team and permanent deletion. Two-step sign-in is optional |
| Catalog editor | Brands, products, collections. Cannot delete or send email |
| Marketing | Homepage, report drafts, social, chart notes. Cannot change the catalog |
| Analyst | Read only |
| Fulfilment | Orders only: buy from the brands, enter tracking, flag problems. No refunds, no catalog |
| Support | Orders: answer buyers, returns, and refunds up to $100 at a time. Larger refunds need an Admin |

Every Server Action checks the role itself (`requirePermission`); hiding a button is never the only protection.

## Store reviews

Owners and admins can manage genuine, store-wide reviews at `/admin/reviews`. New and CSV-imported rows are drafts; publish only after checking authentic provenance and display consent. One CSV upload may contain up to 20,000 review rows and 20 MB. The browser previews all chunks, then imports through independently validated batches of at most 100 rows and 400 KB serialized payload. Keep the tab open while processing. Stop after the current batch or retry the same original file after an interruption; the database duplicate guard skips saved rows. Original line outcomes and counts distinguish imported, duplicate, invalid, failed, unconfirmed, and unattempted rows. Imports never publish. Bulk controls select visible rows on the current page or take an explicit snapshot of all matching results across pages (up to 20,000 IDs with their current status). Bulk publishing is unavailable until a trusted Street-specific customer feedback linkage can be verified; imported source/consent text alone is not verification. Existing individual workflow remains unchanged. To draft or archive, select a permitted reason unrelated to rating or sentiment and add details. Bulk requests re-authenticate and update at most 100 explicit IDs per transaction, check the selected status under a row lock, and use the same consent and audit protections as individual moderation. A changed status is skipped rather than overwritten; archived reviews cannot be directly published. Stop after the current batch; review per-row results before retrying. Removal means reversible archive, not hard delete. Preserve one-star reviews and original sentiment. Redaction is limited to profanity and privacy, marked visibly in the text; original and reasons remain in the private audit. Removal requires a reason unrelated to rating or sentiment. Photo uploads are re-encoded, stored privately and served only while the review and photo remain consented and published. External image references are provenance only; the server never fetches them. No reviews are seeded. The public product rating and Reviews accordions are hidden until there is at least one published, consented review. Store reviews are globally ordered before pagination: Photos first is the transparent default (active consented photos regardless of rating, then newest), with Newest, Highest rating and Lowest rating available. Every sort includes all published consented reviews and uses the same overall rating, count and distribution.

## Environment variables

See `.env.example`. New ones: `ADMIN_SESSION_SECRET` (optional), `ADMIN_ALLOW_LEGACY_LOGIN` (break-glass), `ALERT_SLACK_WEBHOOK_URL`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`. The cron endpoints now **refuse** requests when `CRON_SECRET` is missing in production.

## When something goes wrong

**Locked out.** Wait 15 minutes (the lockout lifts by itself). If every owner is locked out of their account, set `ADMIN_ALLOW_LEGACY_LOGIN=true`, redeploy, sign in at `/admin/login?mode=legacy` with the shared password, fix the account in Team, then unset the variable.

**Lost phone for two-step sign-in.** An owner opens Team, picks the person and chooses *Reset two-step*. They set it up again at next sign-in. If the owner lost theirs, use the break-glass step above.

**Someone left.** Team, pick them, *Deactivate*. Their sessions end immediately and their history stays in Activity.

**Deleted the wrong product.** Products, status *Trash*, *Restore to the site*. (Needs the accounts migration. Without it, deletes are permanent and ask for confirmation.)

**Homepage went wrong.** Homepage, *Fallback history*, *Restore* the earlier version.

**Numbers look low for a long range.** Look for the yellow banner about the row limit. Use a shorter range.

## Tests

```bash
npm run typecheck   # TypeScript
npm test            # unit and integration tests (no real database needed)
```

CI runs both on every pull request (`.github/workflows/ci.yml`). Tests use an in-memory stand-in for the database REST API (`tests/fakes/supabase-rest.ts`). SQL migrations are checked separately in an in-memory Postgres (see the notes at the top of each migration).

## Later work (not built yet)

- Making range totals (unique visitors, bounce) independent of raw rows. Roll-ups today cover the daily chart only, because unique counts cannot be added across days.
- ~~Separate staging deployment~~ shipped (`staging.streetdotcom.com`, Coolify). ~~Uptime monitoring~~ shipped (`.github/workflows/uptime.yml`). ~~Database backups with a tested restore~~ shipped (`.github/workflows/db-backup.yml`, `db-restore-drill.yml` — needs `VPS_SSH_KEY`/`VPS_HOST`/`VPS_SSH_USER` repo secrets added before they run). A real job queue for scheduled work is still open.
- Brand bounce/unsubscribe stats.
- Moving secrets out of local notes into a secrets manager, and rotating the ones that have lived in plaintext.
