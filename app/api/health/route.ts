import { NextRequest, NextResponse } from "next/server";
import { hasCronSecretAccess } from "@/lib/cron-auth";
import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";
import { readAdminState, writeAdminState, isMissingTableError } from "@/lib/admin-state";

export const maxDuration = 10;

type UptimeStatus = { ok: boolean; checkedAtMs: number; incidentStartedAtMs: number | null };

/**
 * Uptime check, pinged every few minutes by .github/workflows/uptime.yml.
 * The caller (GitHub Actions, outside the VPS) is what actually proves
 * reachability -- if this route can't even be reached, that failure itself
 * IS the signal and the workflow alerts directly (it can't depend on this
 * app being up to tell it the app is down). When this route IS reached, it
 * also checks the database is answering, and records the result in
 * admin_state so /admin can show "last confirmed up" / "down since" without
 * a dedicated monitoring table.
 */
async function handleHealthCheck(request: NextRequest) {
  if (!hasCronSecretAccess(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const nowMs = Date.now();
  let dbOk = true;
  let dbError: string | undefined;

  if (hasSupabaseCatalog()) {
    try {
      await supabaseRest("site_settings?select=key&limit=1", { noStore: true });
    } catch (error) {
      dbOk = false;
      dbError = error instanceof Error ? error.message : "Database check failed";
    }
  }

  // Best-effort: if admin_state itself can't be read/written (e.g. the same
  // outage that's failing the db check above), still answer the health
  // check honestly rather than letting a bookkeeping failure mask the real
  // result.
  let previous: UptimeStatus | null = null;
  try {
    const state = await readAdminState<UptimeStatus | null>("uptime_status", null);
    previous = state.value;
  } catch (error) {
    if (!isMissingTableError(error)) console.error("Street health check: could not read previous uptime_status", error);
  }

  const next: UptimeStatus = {
    ok: dbOk,
    checkedAtMs: nowMs,
    incidentStartedAtMs: dbOk ? null : previous && !previous.ok ? previous.incidentStartedAtMs : nowMs,
  };

  try {
    await writeAdminState("uptime_status", next);
  } catch (error) {
    if (!isMissingTableError(error)) console.error("Street health check: could not write uptime_status", error);
  }

  return NextResponse.json(
    { ok: dbOk, db: dbOk ? "ok" : "error", error: dbError, checkedAt: new Date(nowMs).toISOString() },
    { status: dbOk ? 200 : 503 },
  );
}

/** Cron safety net and manual trigger. */
export async function GET(request: NextRequest) {
  return handleHealthCheck(request);
}
