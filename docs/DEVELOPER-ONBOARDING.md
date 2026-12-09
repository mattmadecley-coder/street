# Developer onboarding (one page)

## Get running
1. Node 22 (the Docker image uses `node:22-slim`). `npm ci`.
2. Copy `.env.example` to `.env.local`. Without Supabase variables the site runs on a safe fallback catalog and admin pages show "not configured".
3. `npm run dev`, open `http://localhost:3000`.

## The commands CI runs (`.github/workflows/ci.yml`, job `checks`)
- `npm run lint` (ESLint: zero errors and no more warnings than the `--max-warnings` limit in `package.json`; lower that number as warnings are fixed)
- `npm run typecheck`
- `npm test` (Node's built-in runner; run with `NODE_ENV` unset or `development`)
- `npm run build` (`next build --webpack`)

Also run `npm audit --omit=dev --audit-level=high` before merging.

## Working rules
- One change per pull request; add a focused test with it. Tests use the in-memory database in `tests/fakes/supabase-rest.ts`; test files start with a `// @ts-nocheck` line by convention.
- Never leave a failed database read looking like zero. Return a `failed` flag and show a banner.
- Put form values into PostgREST filters only through `lib/postgrest-filter.ts` or a UUID check.
- PostgREST returns at most 1,000 rows per request; use `supabaseRestAll` or count-only requests.
- Do not add per-process state without reading "One instance only" in `docs/ARCHITECTURE.md`.
- Schema changes are new files in `supabase/migrations/`, applied by hand; see `docs/ADMIN.md`.

## Where to read next
`docs/ARCHITECTURE.md`, `docs/DATA-DICTIONARY.md`, `docs/RUNBOOK.md`, `docs/ADMIN.md`, `docs/BACKUP-RESTORE.md`.
