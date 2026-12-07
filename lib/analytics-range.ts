import { getAnalyticsRowsLight, getEarliestEventMs } from "@/lib/analytics";
import { buildAnalyticsTrend } from "@/lib/analytics-audience";
import { mapSummary, type RangeRollup, type RollupRange, type Summary } from "@/lib/analytics-range-map";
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
export type { RankedRow, RangeRollup, RollupRange } from "@/lib/analytics-range-map";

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

export async function loadRangeRollup(range: RollupRange, nowMs = Date.now()): Promise<RangeRollup | null> {
  if (!hasSupabaseCatalog() || range.hourly || range.startDateInput === range.endDateInput) return null;
  const tz = range.timeZone;
  const key = `${tz}|${range.startDateInput}|${range.endDateInput}|${Math.floor(nowMs / CACHE_MS)}`;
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
  const lastStored = range.endDateInput < today ? range.endDateInput : yesterday;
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
