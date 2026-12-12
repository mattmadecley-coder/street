import { getAnalyticsRowsLight, getEarliestEventMs } from "@/lib/analytics";
import { buildAnalyticsTrend, buildReturningTrend } from "@/lib/analytics-audience";
import { mapAudience, mapCatalog, mapCommerce, mapDiscovery, mapFunnel, mapHealth, mapSummary, type CatalogRollup, type CommerceRollup, type DiscoveryRollup, type HealthRollup, type OverviewFunnel, type AudienceMix, type AudienceRollup, type AudienceSummary, type RangeRollup, type RollupRange, type Summary } from "@/lib/analytics-range-map";
import { buildVisitorDayRows, type VisitorDayDim, type VisitorDayRow } from "@/lib/analytics-visitor-day";
import { inWindow } from "@/lib/analytics-metrics";
import { addDaysToYmd, easternYmdOf, parseDateInput, ymdToInputValue, zonedMidnightToUtcMs } from "@/lib/date-range";
import { hasSupabaseCatalog, supabaseRest, supabaseRestAll } from "@/lib/supabase-rest";

/**
 * Range summaries for multi-day windows (7 days, 30 days, custom), served from the per-visitor daily
 * roll-up through the SQL function analytics_range_summary instead of loading raw events. Completed days
 * come from the stored rows; today (which is still changing) is built live from today's raw events and
 * passed in alongside, so the result is current and each visitor is classified once across the range.
 *
 * Returns null whenever it cannot answer exactly (single-day or hourly ranges, roll-ups not deployed, a
 * completed day not stored yet), and callers fall back to the raw-event path they already have.
 */
export { mapSummary } from "@/lib/analytics-range-map";
export type { AudienceRollup, RankedRow, RangeRollup, RollupRange } from "@/lib/analytics-range-map";

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = parseDateInput(to);
  let cursor = parseDateInput(from);
  if (!cursor || !end) return out;
  for (let guard = 0; guard < 800; guard += 1) {
    const current = ymdToInputValue(cursor);
    if (current > to) break;
    out.push(current);
    cursor = addDaysToYmd(cursor, 1);
  }
  return out;
}

/** True when every completed day in [from, to] has a stored visitor-level roll-up (rollup_version 2). */
async function completedDaysCovered(tz: string, from: string, to: string, earliestDay: string | null): Promise<boolean> {
  if (to < from) return true;
  const firstNeeded = earliestDay && earliestDay > from ? earliestDay : from;
  if (firstNeeded > to) return true;
  const expected = daysBetween(firstNeeded, to).length;
  if (expected >= 800) return false; // very long ranges: let the raw path handle them rather than trust a capped count
  const rows = await supabaseRestAll<Array<{ day: string }>>(`analytics_daily?select=day&tz=eq.${encodeURIComponent(tz)}&day=gte.${firstNeeded}&day=lte.${to}&rollup_version=gte.2&order=day.asc`, 1000, 2000, { revalidateSeconds: 60 });
  return rows.length >= expected;
}

const cache = new Map<string, { at: number; value: RangeRollup | null }>();
const CACHE_MS = 60_000;

export async function loadRangeRollup(range: RollupRange, nowMs = Date.now(), allowSingleDay = false): Promise<RangeRollup | null> {
  if (!hasSupabaseCatalog() || range.hourly || (!allowSingleDay && range.startDateInput === range.endDateInput)) return null;
  const tz = range.timeZone;
  const key = `${allowSingleDay ? "s|" : ""}${tz}|${range.startDateInput}|${range.endDateInput}|${Math.floor(nowMs / CACHE_MS)}`;
  const hit = cache.get(key);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.value;
  const value = await compute(range, nowMs);
  cache.set(key, { at: nowMs, value });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return value;
}

async function compute(range: RollupRange, nowMs: number): Promise<RangeRollup | null> {
  const tz = range.timeZone;
  const today = ymdToInputValue(easternYmdOf(nowMs, tz));
  const yesterday = ymdToInputValue(addDaysToYmd(parseDateInput(today)!, -1));
  // A past range that stops part-way through its last day (the comparison window of an in-progress range is cut to
  // the same elapsed time): that one partial day is read live, bounded by the cut, and every earlier day is stored.
  const endDay = parseDateInput(range.endDateInput);
  const nextMidnightMs = endDay ? zonedMidnightToUtcMs(addDaysToYmd(endDay, 1), tz) : 0;
  const partialPastEnd = Boolean(endDay) && range.endDateInput < today && range.endMs < nextMidnightMs - 1000;
  const lastStored = partialPastEnd
    ? ymdToInputValue(addDaysToYmd(endDay!, -1))
    : range.endDateInput < today ? range.endDateInput : yesterday;
  const includesToday = range.endDateInput >= today && range.startDateInput <= today;

  try {
    const earliestMs = await getEarliestEventMs();
    const earliestDay = earliestMs === null ? null : ymdToInputValue(easternYmdOf(earliestMs, tz));
    if (!(await completedDaysCovered(tz, range.startDateInput, lastStored, earliestDay))) return null;

    let extra: VisitorDayRow[] = [];
    let extraDim: VisitorDayDim[] = [];
    let todayTruncated = false;
    if (includesToday) {
      const startMs = zonedMidnightToUtcMs(parseDateInput(today)!, tz);
      const live = await getAnalyticsRowsLight(new Date(startMs).toISOString());
      todayTruncated = live.truncated;
      const built = buildVisitorDayRows(today, tz, inWindow(live.events, startMs, nowMs + 1), inWindow(live.clicks, startMs, nowMs + 1));
      extra = built.rows;
      extraDim = built.dims;
    } else if (partialPastEnd) {
      const startMs = zonedMidnightToUtcMs(endDay!, tz);
      const live = await getAnalyticsRowsLight(new Date(startMs).toISOString(), new Date(range.endMs).toISOString());
      todayTruncated = live.truncated;
      const built = buildVisitorDayRows(range.endDateInput, tz, inWindow(live.events, startMs, range.endMs), inWindow(live.clicks, startMs, range.endMs));
      extra = built.rows;
      extraDim = built.dims;
    }

    const summary = await supabaseRest<Summary>("rpc/analytics_range_summary", {
      method: "POST",
      body: { p_tz: tz, p_from: range.startDateInput, p_to: lastStored < range.startDateInput ? range.startDateInput : lastStored, p_extra: extra, p_extra_dim: extraDim },
      noStore: true,
    });
    const skeleton = buildAnalyticsTrend([], [], { startMs: range.startMs, endMs: range.endMs, hourly: false }, new Set(), tz);
    return { ...mapSummary(summary, skeleton), todayTruncated };
  } catch (error) {
    // Missing function or table (migration not applied yet) or a transient failure: use the raw path.
    console.warn("Street range roll-up unavailable, falling back to raw events", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Audience tab data from the same roll-up: headline numbers for the range (single days included), returning vs
 * first-time visitors, the 90-day retention panel, traffic sources and devices. Each piece is one small SQL
 * query, so nothing depends on how many raw events there are. Returns null (callers use the raw-event path)
 * for hourly ranges, when the roll-up functions are not deployed, or when a completed day in the 90-day
 * history window is not stored yet.
 */
export type AudienceLoad = { range: RangeRollup; audience: AudienceRollup; funnel: OverviewFunnel; discovery?: DiscoveryRollup; commerce?: CommerceRollup; catalog?: CatalogRollup; health?: HealthRollup };

/** Placeholder for the panels Tracking health does not show (retention, returning visitors). */
const EMPTY_AUDIENCE_SUMMARY = { total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] };

const audienceCache = new Map<string, { at: number; value: AudienceLoad | null }>();

export async function loadAudienceRollup(range: RollupRange, nowMs = Date.now(), wants: { discovery?: boolean; commerce?: boolean; catalog?: boolean; health?: boolean } = {}): Promise<AudienceLoad | null> {
  if (!hasSupabaseCatalog() || range.hourly) return null;
  const key = `${wants.discovery ? "d|" : ""}${wants.commerce ? "c|" : ""}${wants.catalog ? "k|" : ""}${wants.health ? "h|" : ""}${range.timeZone}|${range.startDateInput}|${range.endDateInput}|${Math.floor(nowMs / CACHE_MS)}`;
  const hit = audienceCache.get(key);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.value;
  const value = await computeAudience(range, nowMs, Boolean(wants.discovery), Boolean(wants.commerce), Boolean(wants.catalog), Boolean(wants.health));
  audienceCache.set(key, { at: nowMs, value });
  if (audienceCache.size > 50) audienceCache.delete(audienceCache.keys().next().value as string);
  return value;
}

async function computeAudience(range: RollupRange, nowMs: number, wantDiscovery: boolean, wantCommerce = false, wantCatalog = false, wantHealth = false, attempt = 0): Promise<AudienceLoad | null> {
  const tz = range.timeZone;
  const todayYmd = easternYmdOf(nowMs, tz);
  const today = ymdToInputValue(todayYmd);
  const yesterday = ymdToInputValue(addDaysToYmd(todayYmd, -1));
  const lastStored = range.endDateInput < today ? range.endDateInput : yesterday;
  const includesToday = range.endDateInput >= today && range.startDateInput <= today;
  const rangeTo = range.endDateInput > today ? today : range.endDateInput;
  const histFloor = ymdToInputValue(addDaysToYmd(todayYmd, -90));
  // Tracking health alone needs only the range and its own roll-up, not the 90-day retention history or the audience/funnel panels.
  const lean = wantHealth && !wantDiscovery && !wantCommerce && !wantCatalog;
  const histFrom = lean || range.startDateInput < histFloor ? range.startDateInput : histFloor;

  try {
    const earliestMs = await getEarliestEventMs();
    const earliestDay = earliestMs === null ? null : ymdToInputValue(easternYmdOf(earliestMs, tz));
    if (!(await completedDaysCovered(tz, histFrom, lastStored, earliestDay))) return null;

    let extra: VisitorDayRow[] = [];
    let extraDim: VisitorDayDim[] = [];
    let todayTruncated = false;
    if (includesToday) {
      const startMs = zonedMidnightToUtcMs(todayYmd, tz);
      const live = await getAnalyticsRowsLight(new Date(startMs).toISOString());
      todayTruncated = live.truncated;
      const built = buildVisitorDayRows(today, tz, inWindow(live.events, startMs, nowMs + 1), inWindow(live.clicks, startMs, nowMs + 1));
      extra = built.rows;
      extraDim = built.dims;
    }

    const [summary, audienceSummary, mix, funnelRaw, discoveryRaw, commerceRaw, catalogRaw, healthRaw] = await Promise.all([
      supabaseRest<Summary>("rpc/analytics_range_summary", {
        method: "POST",
        body: { p_tz: tz, p_from: range.startDateInput, p_to: lastStored < range.startDateInput ? range.startDateInput : lastStored, p_extra: extra, p_extra_dim: extraDim },
        noStore: true,
      }),
      lean ? Promise.resolve(EMPTY_AUDIENCE_SUMMARY as AudienceSummary) : supabaseRest<AudienceSummary>("rpc/analytics_audience_summary", {
        method: "POST",
        body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_hist_from: histFrom, p_extra: extra },
        noStore: true,
      }),
      lean ? Promise.resolve({ sources: [], devices: [] } as unknown as AudienceMix) : supabaseRest<AudienceMix>("rpc/analytics_audience_mix", {
        method: "POST",
        body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
        noStore: true,
      }),
      lean ? Promise.resolve({} as Record<string, unknown>) : supabaseRest<Record<string, unknown>>("rpc/analytics_overview_funnel", {
        method: "POST",
        body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
        noStore: true,
      }),
      wantDiscovery
        ? supabaseRest<Record<string, unknown>>("rpc/analytics_discovery_summary", {
            method: "POST",
            body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
            noStore: true,
          })
        : Promise.resolve(null),
      wantCommerce
        ? supabaseRest<Record<string, unknown>>("rpc/analytics_commerce_summary", {
            method: "POST",
            body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
            noStore: true,
          })
        : Promise.resolve(null),
      wantCatalog
        ? supabaseRest<Record<string, unknown>>("rpc/analytics_catalog_summary", {
            method: "POST",
            body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
            noStore: true,
          })
        : Promise.resolve(null),
      wantHealth
        ? supabaseRest<Record<string, unknown>>("rpc/analytics_health_summary", {
            method: "POST",
            body: { p_tz: tz, p_from: range.startDateInput, p_to: rangeTo, p_start: new Date(range.startMs).toISOString(), p_end: new Date(range.endMs).toISOString(), p_extra: extra },
            noStore: true,
          })
        : Promise.resolve(null),
    ]);
    const window = { startMs: range.startMs, endMs: range.endMs, hourly: false };
    const skeleton = buildAnalyticsTrend([], [], window, new Set(), tz);
    const returningSkeleton = buildReturningTrend([], window, new Set(), tz).points;
    return { range: { ...mapSummary(summary, skeleton), todayTruncated }, audience: mapAudience(audienceSummary, mix, returningSkeleton), funnel: mapFunnel(funnelRaw), ...(wantDiscovery ? { discovery: mapDiscovery(discoveryRaw) } : {}), ...(wantCommerce ? { commerce: mapCommerce(commerceRaw) } : {}), ...(wantCatalog ? { catalog: mapCatalog(catalogRaw) } : {}), ...(wantHealth ? { health: mapHealth(healthRaw) } : {}) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // One bounded retry on an API statement timeout: the first attempt has already pulled the roll-up pages into cache, so a stall (memory or disk pressure on the host) usually clears, and the retry is far cheaper than the truncated raw-event fallback.
    if (attempt === 0 && /statement timeout/i.test(message)) {
      console.warn("Street audience roll-up statement timeout, retrying once", message);
      return computeAudience(range, nowMs, wantDiscovery, wantCommerce, wantCatalog, wantHealth, 1);
    }
    console.warn("Street audience roll-up unavailable, falling back to raw events", message);
    return null;
  }
}