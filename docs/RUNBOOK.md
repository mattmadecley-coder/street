# Street runbook: when something is wrong

Written for someone who has never run this site. Nothing here contains a secret; secrets live in Coolify (app environment) and GitHub Actions secrets. For admin features see `docs/ADMIN.md`; for backups see `docs/BACKUP-RESTORE.md`.

## What runs where

- **App:** Next.js (standalone Docker build) on a Netcup VPS, deployed by Coolify from the `Dockerfile`. One container.
- **Database:** self-hosted Supabase (Postgres plus PostgREST) on the same VPS. The app talks to it over HTTP with the service role key.
- **DNS and CDN:** Cloudflare.
- **Scheduled jobs and monitoring:** GitHub Actions (`.github/workflows/`): `cron.yml` (catalog sync, classifier, alerts, email sending, reports), `uptime.yml` (every 10 minutes), `db-backup.yml` (daily), `db-restore-drill.yml`.
- **Email:** Resend. **AI classification:** OpenRouter. **Queue for some jobs:** QStash.

## The site is down

1. Check `https://<site>/api/health/live` from outside (it needs no login). If it answers, the app is up and the problem is a page or the database.
2. GitHub Actions `uptime.yml` already pings the app and alerts when it stops answering; the `/admin` home page also shows "last confirmed up" or "down since".
3. In Coolify, open the production application and look at the container state and logs. A container that keeps restarting usually means a bad environment variable or an out-of-memory kill (the VPS has 4 GB and builds run on the same machine).
4. If a deploy is building, wait for it; a build takes roughly 10 to 15 minutes and the old container keeps serving until the new one is healthy. Do not cancel or restart a running deployment.
5. If the database does not answer, `/api/health` (needs the cron secret) reports it, and pages that read it show an "unavailable" notice instead of zeros. Restart the database container in Coolify, then re-check.

## Deploy and roll back

- Merging to `main` does **not** deploy production by itself. Production is deployed from Coolify (application "Street", queue a deployment of `main`). CI (`checks` job in `ci.yml`: lint, type check, tests, build) must be green before merging.
- To roll back: in Coolify, redeploy the last known good commit. This has not been rehearsed on this setup; do it once on a quiet day and write down the exact clicks here.
- Database changes are SQL files in `supabase/migrations/`, applied by hand (see "Database changes" in `docs/ADMIN.md`). They are not undone by a code rollback, so write migrations that are safe for both the old and new code.

## Restore from backup

See `docs/BACKUP-RESTORE.md`. Backups are encrypted, made daily, and a restore drill workflow proves they restore.

## Rotate a secret

Change the value in Coolify (application environment), redeploy, then confirm. If the secret is also used by GitHub Actions, change it there too.

| Secret | Where it is used | After rotating |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | every database call | redeploy; check `/api/health` |
| `CRON_SECRET` | cron endpoints, health check; also a GitHub Actions secret | update both places, run the cron workflow once |
| `ADMIN_SESSION_SECRET` | signs admin sessions | everyone is signed out |
| `ADMIN_PASSWORD` | legacy shared login (keep `ADMIN_ALLOW_LEGACY_LOGIN` not `true`) | change, redeploy |
| `OPENROUTER_API_KEY` | AI classifier | check the "AI classifier" item in admin alerts |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | sending email, delivery webhooks | send a test email |
| `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | queue jobs | rotate the signing keys in QStash first (current to next) |
| `ALERT_SLACK_WEBHOOK_URL` | alert messages | trigger the alerts cron |

Admin personal access tokens (MCP) are created and revoked inside the admin, not in the environment.

## Things that behave differently than you might expect

- **The admin login rate limit fails open.** Failed sign-ins are counted in the `admin_login_attempts` table. If the database is not configured or the read fails, the check returns "not locked" so that a database outage does not lock the owner out. While the database is down, sign-in attempts are not throttled (a database outage also blocks sign-in itself, so the window is narrow). Put a Cloudflare rate-limit rule on `/admin/login` as the second layer.
- **Several caches and counters live in the memory of one app process** (see "One instance only" in `docs/ARCHITECTURE.md`). They reset on every restart or deploy, and they would not be shared if the app ever ran as two containers.
- **The "Re-run the AI" button sends at most 500 products per click**; click again for the rest.
- **AI classification has a per-run spend budget kept in the database** (`STREET_CLASSIFIER_RUN_BUDGET`, default 400 products; 0 pauses classification). A run is a chain of batches; it ends, and the budget resets, after `STREET_CLASSIFIER_RUN_IDLE_SECONDS` (default 3600, minimum 60) with nothing granted. When the budget is used up the chain stops and the rest stay pending until the next run starts. If the budget cannot be read (for example the migration `20261209_classification_run_budget.sql` has not been applied) nothing is sent to the AI. Products the AI refused (out of credits) are refunded to the budget. Keep an OpenRouter account limit as well, but this guard does not depend on it.
- **Every production deploy is queued by hand;** a second Coolify application may also build on every merge. Find out what it is before relying on it.
