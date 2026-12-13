import { getAnalyticsRowsLight, readSiteEvents } from "@/lib/analytics";
import { buildWindowStats, inWindow } from "@/lib/analytics-metrics";
import { loadRangeRollup, type RollupRange } from "@/lib/analytics-range";
import { evaluateAlertRules, type Alert } from "@/lib/admin-alert-rules";
import { DEFAULT_ALERT_THRESHOLDS, normalizeThresholds, type AlertThresholds } from "@/lib/alert-thresholds";
import { splitAlerts, type AlertState, type AlertStates } from "@/lib/alert-states";
import { readAdminState } from "@/lib/admin-state";
import { getBrandDirectory, getBrandSyncStatuses } from "@/lib/catalog-store";
import { addDaysToYmd, parseDateInput, resolveDateRange, ymdToInputValue } from "@/lib/date-range";
import { getAdminTimeZone } from "@/lib/admin-timezone";
import { hasSupabaseCatalog, supabaseRestPage } from "@/lib/supabase-rest";
import { createSharedResult } from "@/lib/shared-result";
import { computeStoreAlerts, mergeStoreAlerts } from "@/lib/store-alerts";


export type { Alert };

/** Matching row count, or null when the database could not be read (never 0 for a failure). */
async function countSince(path: string): Promise<number | null> {
  if (!hasSupabaseCatalog()) return 0;
  try {
    // from/to: {0,0} asks PostgREST for a single row but the Content-Range
    // response header still reports the full matching count.
    const result = await supabaseRestPage(path, { from: 0, to: 0 }, { noStore: true });
    return result.total;
  } catch (error) {
    console.error("Street alert count failed", error);
    return null;
  }
}

/** Evaluates every admin alert rule against live data. Shared by the Alerts page and the top-bar bell. */
export async function computeAdminAlerts(thresholds: AlertThresholds = DEFAULT_ALERT_THRESHOLDS): Promise<Alert[]> {
  const nowMs = Date.now();
  const timeZone = await getAdminTimeZone();

  // Last 7 complete days (today is still in progress) against the 7 before.
  const yesterday = parseDateInput(resolveDateRange({ range: "yesterday" }, { timeZone, nowMs }).startDateInput);
  if (!yesterday) return [];
  const window = resolveDateRange(
    { range: "custom", start: ymdToInputValue(addDaysToYmd(yesterday, -6)), end: ymdToInputValue(yesterday), compare: "previous" },
    { timeZone, nowMs },
  );
  const compare = window.compare;
  if (!compare) return [];

  const sinceIso = new Date(compare.startMs).toISOString();
  const errorTypes = "event_type=in.(javascript_error,unhandled_rejection,broken_image,admin_render_error)";
  // Both seven-day windows come from the per-visitor daily roll-up in SQL (the same likely-human rules as the
  // dashboard) instead of reading up to 14 days of raw events. The raw read is only the fallback when a completed
  // day is not stored yet or the roll-up is unavailable.
  const rollupRange = (r: { startMs: number; endMs: number; startDateInput: string; endDateInput: string }): RollupRange => ({ startMs: r.startMs, endMs: r.endMs, hourly: false, timeZone, startDateInput: r.startDateInput, endDateInput: r.endDateInput });
  const [currentRollup, previousRollup] = await Promise.all([loadRangeRollup(rollupRange(window), nowMs), loadRangeRollup(rollupRange(compare), nowMs)]);
  const useRollup = Boolean(currentRollup && previousRollup);
  const [{ events, clicks, truncated }, latestRead, technicalErrors, brokenImages, brands, syncStatuses] = await Promise.all([
    useRollup ? Promise.resolve({ events: [], clicks: [], truncated: false }) : getAnalyticsRowsLight(sinceIso),
    readSiteEvents(1),
    countSince(`site_events?select=id&${errorTypes}&created_at=gte.${encodeURIComponent(new Date(window.startMs).toISOString())}&created_at=lt.${encodeURIComponent(new Date(window.endMs).toISOString())}`),
    countSince(`site_events?select=id&event_type=eq.broken_image&created_at=gte.${encodeURIComponent(new Date(window.startMs).toISOString())}&created_at=lt.${encodeURIComponent(new Date(window.endMs).toISOString())}`),
    getBrandDirectory(),
    getBrandSyncStatuses(),
  ]);

  // Stale brand syncs: a brand whose store isn't closed/password-protected
  // (that case is an expected skip, not staleness -- see lib/catalog-store.ts)
  // but hasn't completed a real sync in days.
  const staleCutoff = nowMs - thresholds.staleSyncDays * 86400000;
  const staleBrandNames = brands
    .filter((brand) => brand.catalogEnabled && brand.storefrontStatus !== "closed")
    .map((brand) => ({ brand, status: syncStatuses.get(brand.slug) }))
    .filter(({ status }) => !status?.lastSuccessAt || new Date(status.lastSuccessAt).getTime() < staleCutoff)
    .map(({ brand }) => brand.name);

  const analyticsAlerts = evaluateAlertRules({
    nowMs,
    latestEventAtMs: latestRead.rows[0] ? new Date(latestRead.rows[0].created_at).getTime() : 0,
    current: currentRollup && previousRollup ? currentRollup.stats : buildWindowStats(inWindow(events, window.startMs, window.endMs), inWindow(clicks, window.startMs, window.endMs)),
    previous: currentRollup && previousRollup ? previousRollup.stats : buildWindowStats(inWindow(events, compare.startMs, compare.endMs), inWindow(clicks, compare.startMs, compare.endMs)),
    technicalErrors: technicalErrors ?? 0,
    brokenImages: brokenImages ?? 0,
    unavailable: [...(latestRead.failed ? (["events"] as const) : []), ...(technicalErrors === null ? (["errors"] as const) : []), ...(brokenImages === null ? (["images"] as const) : [])],
    staleBrandNames,
    truncated,
  }, thresholds);
  // Orders and payments: late orders, sold-out items, failed payments, refunds, chargebacks.
  const storeAlerts = await computeStoreAlerts(nowMs).catch((error) => {
    console.error("Street store alerts failed", error);
    return [];
  });
  return mergeStoreAlerts(analyticsAlerts, storeAlerts);
}

export type AlertView = {
  /** Alerts that need attention now (never contains the "all clear" notice). */
  active: Alert[];
  /** Alerts an admin has acknowledged or snoozed. */
  silenced: Array<{ alert: Alert; state: AlertState }>;
  thresholds: AlertThresholds;
  /** False until the admin_state migration is applied; acknowledge/snooze/thresholds are off until then. */
  statesAvailable: boolean;
  critical: number;
};

/** Alerts with the admin's thresholds applied and acknowledged/snoozed ones set aside. */
export const ALERT_VIEW_TTL_MS = 2 * 60_000;
// Home, the bell and the alerts page share one computed result (audit B3).
const shared = createSharedResult<AlertView>(ALERT_VIEW_TTL_MS, () => computeAlertView(Date.now()));

/** Computes alerts fresh (cron and the alerts page) and refreshes the shared result. */
export async function loadAlertView(nowMs: number = Date.now()): Promise<AlertView> {
  return shared.refresh(() => computeAlertView(nowMs));
}

/** The shared result while under two minutes old; if a refresh fails, the last good one (flagged stale). */
export async function getAlertViewShared(): Promise<{ view: AlertView; asOfMs: number; stale: boolean }> {
  const result = await shared.get();
  return { view: result.value, asOfMs: result.asOfMs, stale: result.stale };
}

async function computeAlertView(nowMs: number): Promise<AlertView> {
  const [thresholdState, statesState] = await Promise.all([
    readAdminState<unknown>("alert_thresholds", {}),
    readAdminState<AlertStates>("alert_states", {}),
  ]);
  const thresholds = normalizeThresholds(thresholdState.value);
  const alerts = (await computeAdminAlerts(thresholds)).filter((alert) => alert.severity !== "info");
  const { active, silenced } = splitAlerts(alerts, statesState.value, nowMs);
  return { active, silenced, thresholds, statesAvailable: statesState.available, critical: active.filter((alert) => alert.severity === "critical").length };
}

/** Number of alerts needing attention (acknowledged/snoozed ones excluded), from the same shared result Home uses. `unavailable` is true when nothing could be computed, so the bell never reads that as "0 alerts". */
export async function getAdminAlertSummary(): Promise<{ count: number; critical: number; unavailable?: boolean }> {
  try {
    const { view } = await getAlertViewShared();
    return { count: view.active.length, critical: view.critical };
  } catch (error) {
    console.error("Street alert summary failed", error);
    return { count: 0, critical: 0, unavailable: true };
  }
}

/** Forget the memoized bell count (called after an alert is acknowledged, snoozed or restored). */
export function resetAlertSummaryCache() {
  shared.reset();

}
