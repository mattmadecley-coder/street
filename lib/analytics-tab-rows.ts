// Per-tab row loading for the Analytics drill-down tabs (audit C1).
//
// Before: every drill-down tab read up to 50,000 rows of every event type with
// all 25 columns (metadata JSON included). Now each tab reads
//   1. "base" rows: every event type EXCEPT the tab's detail types, with only the
//      columns that audience qualification, the headline tiles and the
//      all-event breakdowns use (no metadata, query, price, title...), and
//   2. "detail" rows: only the event types the tab itself breaks down, with the
//      full column set.
// The two are merged back into one list, so every calculation sees the same
// set of events it saw before (qualification and session counts still include
// every type) and the numbers do not change.

export type AnalyticsTabKey = "overview" | "audience" | "discovery" | "commerce" | "catalog" | "health";

/**
 * Bag adds and checkout starts carry the product and price that the headline Estimated value weights. They are rare, so tabs whose
 * detail types do not already include them read them in full too; otherwise the single-day raw path undercounts Estimated value
 * (yesterday on Discovery showed $66 against the daily total of $150.43).
 */
const ESTIMATE_INPUT_TYPES = ["add_to_cart", "cart_checkout_click"];

/** Event types each drill-down tab reads in full (metadata, query, product ids...). */
export const TAB_DETAIL_TYPES: Record<Exclude<AnalyticsTabKey, "overview">, string[]> = {
  // Audience uses identity, time, session and device columns, plus the rare bag-add and checkout rows the Estimated value needs.
  audience: [...ESTIMATE_INPUT_TYPES],
  discovery: ["search", "filter_applied", "sort_changed", "category_view", "product_view", "product_impression", "product_click", ...ESTIMATE_INPUT_TYPES],
  commerce: ["add_to_cart", "add_to_cart_blocked", "cart_checkout_click"],
  catalog: ["product_impression", "product_click", "product_view", ...ESTIMATE_INPUT_TYPES],
  health: ["javascript_error", "unhandled_rejection", "broken_image", "admin_render_error", "page_performance", ...ESTIMATE_INPUT_TYPES],
};

/**
 * Columns every row needs: audience qualification (analyzeAudience), headline
 * tiles (buildWindowStats), session/retention/returning logic and the
 * source-component breakdown. Everything else is only read from detail types.
 */
/**
 * Tabs whose detail types are the telemetry-noise types (a single runaway browser wrote
 * 48,000 rows in 50 minutes on 2026-11-27). Their detail read is the big one, so it goes
 * first and the base read starts at its cut-off instead of the other way round.
 */
export const DETAIL_FIRST_TABS: ReadonlyArray<string> = ["health"];

export const BASE_EVENT_SELECT = "event_type,anonymous_user_id,session_id,brand_slug,results_count,path,referrer,source_component,device_type,browser,operating_system,screen_width,landing_path,utm_source,created_at";

const at = (row: { created_at: string }) => {
  const parsed = Date.parse(row.created_at);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Merges the base and detail reads (each newest-first, each capped) into one
 * newest-first list with uniform time coverage: when either read hit its cap,
 * rows older than the newer of the two cut-offs are dropped so a window is
 * never half base rows and half detail rows.
 */
export function mergeTabRows<T extends { created_at: string }>(base: T[], detail: T[], cap: number): { events: T[]; truncated: boolean } {
  const baseTruncated = base.length >= cap;
  const detailTruncated = detail.length >= cap;
  let floor = Number.NEGATIVE_INFINITY;
  if (baseTruncated && base.length) floor = Math.max(floor, at(base[base.length - 1]));
  if (detailTruncated && detail.length) floor = Math.max(floor, at(detail[detail.length - 1]));
  const keep = (row: T) => at(row) >= floor;
  const events = [...base.filter(keep), ...detail.filter(keep)].sort((a, b) => at(b) - at(a));
  return { events, truncated: baseTruncated || detailTruncated };
}

/**
 * Lower bound for the detail read. When the base read was capped, its oldest row
 * is the coverage floor (mergeTabRows drops anything older), so the detail read
 * starts there instead of fetching up to another cap of rows that are discarded.
 * Otherwise the detail read uses the requested cut-off.
 */
export function detailReadSince<T extends { created_at: string }>(base: T[], cap: number, sinceIso: string): string {
  if (base.length < cap || !base.length) return sinceIso;
  const floorMs = at(base[base.length - 1]);
  return floorMs > Date.parse(sinceIso) ? new Date(floorMs).toISOString() : sinceIso;
}