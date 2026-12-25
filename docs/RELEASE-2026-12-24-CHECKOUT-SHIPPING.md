# Street checkout shipping validation and diagnostics — release candidate 2026-12-24

## Scope and base
- Base: production revision e55e2ec4d96ef3eafcbc538a7bf38eeff7057258; verified remote main still pointed there during preparation.
- Branch: fix/checkout-shipping-20261224. Isolated from all other worktrees.
- No DB schema change, bulk update, payment capture, provider live test, or external promotion is part of this release.

## Behavior
- Checkout shows the intersection of configured brand destinations with the supported, postal-based format list (89 countries). Empty brand country configuration remains eligible for a live quote, not a guarantee of delivery. Countries outside the format list or cart eligibility are directed to support. Brand cart restrictions and the selected country are enforced again at the server and payment-intent boundary. A cart consisting solely of non-US-compatible products can reach checkout and choose an eligible country.
- US ZIP/ZIP+4 (including nine consecutive digits) and Canadian postal codes (including lower case and omitted spaces) normalize at both layers. Other offered countries have format-specific validation; this checks syntax, not whether a real street address exists. Region requirements are country-aware.
- The browser never submits partial addressed quotes or marks them as shipping failures. Country changes reset state/postal code. Old/canceled/stale totals cannot enable payment; retry and 25-second timeouts have explicit handling.
- Explicit "no delivery options" never becomes a fallback. Existing US provider-outage fallback remains. A foreign outage can use a fallback only if the brand explicitly enables that destination; otherwise the brand must return an actual rate. Pending/unavailable international shipping cannot be charged.
- Admin > Analytics > Sales > Shipping quote diagnostics: consent-respecting first-party request/result counts, quoted/fallback/unavailable/cart/network/HTTP/timeout outcomes, mean and 95th-percentile elapsed milliseconds. Abandoned/superseded/missing-result requests do not count as failures. Server logs record fixed outcome and bounded duration only; no destination or personal checkout information is added to telemetry. No new GA/advertising events.

## Verification before deploy
- Full Node test suite: 859 passed, 9 skipped, 0 failures; lint passed with 0 errors and 118 warnings (within existing project threshold). Final focused 11 tests and Chromium fixture also passed.
- Synthetic actual checkout route: US and CA normalizing, provider failure fallback, brand restriction intersection, foreign unconfirmed rate and explicit no-options response blocked. No payment intents or actual third-party requests.
- Offline Chromium fixture runs the actual React checkout component with synthetic cart, mocked Stripe, and exclusively mocked quote/analytics endpoints; invalid/valid ZIP, country switching, stale quote payment prevention, cancellation vs timeout, retry and CA-only cart verified. Run: python tests/checkout-client-browser.fixture.py (local Playwright/Chromium).
- Local Next production build compiled, typechecked, and prerendered. This Windows candidate used identical lockfile dependencies via a local junction; standalone file tracing warned about external dependency paths. CI/Coolify must rebuild with a clean normal npm ci/Docker dependency directory, rather than using this local standalone artifact.
- Production backup workflow run 51624455717 succeeded 2026-12-24 at 16:25 UTC (base SHA); encrypted artifact exists and is not expired. Do not decrypt or download for code-only release.

## Deployment gate and rollback
1. Confirm Coolify's currently running healthy production revision and remote main still match the base SHA; also check there is no concurrent deployment. If either differs, review/rebase before any deployment.
2. Review isolated diff, use normal GitHub checks (lint, types, tests, build), require clean dependencies/standalone build. Merge by fast-forward only if remote main has not changed; don't overwrite another branch. Run no migrations.
3. Queue normal Coolify web application deployment; keep old healthy image until new image is ready. Do not alter environment or restart the database. Retain old deployment and exact revision e55e2ec4d96ef3eafcbc538a7bf38eeff7057258 as rollback.
4. Confirm production health endpoint, ordinary HTML checkout and admin route availability, current running image revision. No real customer address, blind live rate request, or payment to smoke-test. Keep the browser fixture and actual route tests as controlled checkout verification. Real customer quote metrics after release provide production confirmation of observed outcomes, not pre-release evidence.
5. If new UI/build/health at fault, redeploy the last known good web revision using Coolify, not a database restore. If rollback leaves diagnostic rows they are compatible with the old generic site_events schema. Existing orders/billing stay unchanged.
