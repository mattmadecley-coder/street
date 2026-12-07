import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";
import { LIGHT_EVENT_TYPES } from "@/lib/analytics-event-types";
import type { OutboundClickRow, SiteEventRow } from "@/lib/analytics";
import { MEANINGFUL_EVENTS, isImpossibleDevice, isSocial } from "@/lib/analytics-audience";
import { ENGAGEMENT_EVENTS, dedupeHandoffs, type Handoff } from "@/lib/analytics-metrics";
import { summarizePurchaseIntent } from "@/lib/analytics-audience";
import { estimateWeightedValue } from "@/lib/analytics-estimated-value";

/**
 * Per-visitor, per-day roll-up (tables analytics_visitor_day / analytics_visitor_day_dim, migration
 * 20261207). Every number the dashboard shows for a date range is derived from these rows by the SQL
 * function analytics_range_summary, so a 7- or 30-day view reads a few thousand compact rows instead of
 * tens of thousands of raw events, and each person is counted once however many days they were active.
 *
 * "Likely human" is decided per visitor across the whole range (see analyzeAudience), so a day's row keeps
 * the visitor's raw facts (page views, meaningful actions, sessions, first/last seen, flags) and counters,
 * and never a verdict. Counters are NOT filtered by the human test here; SQL does that per range.
 */
export type VisitorDayRow = {
  tz: string;
  day: string;
  visitor_id: string;
  page_views: number;
  meaningful_actions: number;
  session_ids: string[];
  engaged_session_ids: string[];
  first_seen: string;
  last_seen: string;
  social: boolean;
  impossible_device: boolean;
  linux_chrome: boolean;
  product_views: number;
  product_clicks: number;
  impressions: number;
  searches: number;
  zero_result_searches: number;
  bag_adds: number;
  brand_visits: number;
  product_visits: number;
  checkout_clicks: number;
  raw_handoffs: number;
  outbound_clicks: number;
  sessions_with_page_view: number;
  bounced_sessions: number;
  intent_value: number;
  estimated_value: number;
};

export type VisitorDayDim = { tz: string; day: string; visitor_id: string; kind: "brand_click" | "search" | "zero_search"; key: string; n: number };

const WRITE_CHUNK = 500;
const ENGAGED_SESSION_EVENTS = new Set(["search", "filter_applied", "product_view"]);

/**
 * One bad value must never make a whole day fail to store (the day would stay un-rolled-up for good), so text
 * going into key columns drops NUL characters (Postgres refuses them) and is capped (btree keys have a size
 * limit), and numbers that are not finite become 0 (JSON would turn NaN into null, which the columns reject).
 */
const clean = (value: string, max = 200) => value.replace(/\u0000/g, "").slice(0, max);
const finite = (value: number) => (Number.isFinite(value) ? value : 0);

const ms = (value: string) => {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Builds the visitor rows and dimension rows for one reporting day from that day's raw events and
 * clicks (already limited to the day). Pure: no database access.
 */
export function buildVisitorDayRows(day: string, tz: string, events: SiteEventRow[], clicks: OutboundClickRow[]): { rows: VisitorDayRow[]; dims: VisitorDayDim[] } {
  const eventsBy = new Map<string, SiteEventRow[]>();
  const clicksBy = new Map<string, OutboundClickRow[]>();
  for (const event of events) if (event.anonymous_user_id) (eventsBy.get(event.anonymous_user_id) ?? eventsBy.set(event.anonymous_user_id, []).get(event.anonymous_user_id)!).push(event);
  for (const click of clicks) if (click.anonymous_user_id) (clicksBy.get(click.anonymous_user_id) ?? clicksBy.set(click.anonymous_user_id, []).get(click.anonymous_user_id)!).push(click);

  const rows: VisitorDayRow[] = [];
  const dims: VisitorDayDim[] = [];
  const visitors = new Set<string>([...eventsBy.keys(), ...clicksBy.keys()]);

  for (const id of visitors) {
    const ev = eventsBy.get(id) ?? [];
    const ck = clicksBy.get(id) ?? [];
    const sessions = new Set<string>();
    const engagedSessions = new Set<string>();
    let first = Number.POSITIVE_INFINITY;
    let last = Number.NEGATIVE_INFINITY;
    let social = false;
    let impossible = false;
    let linuxChrome = false;
    let pageViews = 0;
    let meaningful = 0;
    const count = { product_view: 0, product_click: 0, product_impression: 0, search: 0, zero: 0, add_to_cart: 0 };
    const perSession = new Map<string, { pageViews: number; engaged: boolean }>();
    const handoffs: Handoff[] = [];
    const dimCounts = new Map<string, number>();
    const bump = (kind: VisitorDayDim["kind"], key: string) => dimCounts.set(`${kind}\u0000${key}`, (dimCounts.get(`${kind}\u0000${key}`) ?? 0) + 1);

    for (const event of ev) {
      const at = ms(event.created_at);
      first = Math.min(first, at);
      last = Math.max(last, at);
      if (event.event_type === "page_view") pageViews += 1;
      if (MEANINGFUL_EVENTS.has(event.event_type)) meaningful += 1;
      if (event.session_id) {
        const sid = clean(event.session_id);
        sessions.add(sid);
        if (ENGAGED_SESSION_EVENTS.has(event.event_type)) engagedSessions.add(sid);
        const row = perSession.get(sid) ?? { pageViews: 0, engaged: false };
        if (event.event_type === "page_view") row.pageViews += 1;
        if (ENGAGEMENT_EVENTS.has(event.event_type)) row.engaged = true;
        perSession.set(sid, row);
      }
      social ||= isSocial(event);
      impossible ||= isImpossibleDevice(event);
      linuxChrome ||= event.browser === "Chrome" && event.operating_system === "Linux";
      if (event.event_type === "product_view") count.product_view += 1;
      else if (event.event_type === "product_click") count.product_click += 1;
      else if (event.event_type === "product_impression") count.product_impression += 1;
      else if (event.event_type === "add_to_cart") count.add_to_cart += 1;
      else if (event.event_type === "search") {
        count.search += 1;
        const query = event.query ? clean(event.query.toLowerCase().trim()) : "";
        if (query) bump("search", query);
        if (event.results_count === 0) {
          count.zero += 1;
          if (query) bump("zero_search", query);
        }
      } else if (event.event_type === "cart_checkout_click") {
        handoffs.push({ key: `${id}::checkout:${event.brand_slug ?? "unknown"}`, at: ms(event.created_at), kind: "checkout", visitor: id });
      }
    }

    for (const click of ck) {
      const at = ms(click.created_at);
      first = Math.min(first, at);
      last = Math.max(last, at);
      meaningful += 1;
      if (click.session_id) {
        const sid = clean(click.session_id);
        sessions.add(sid);
        engagedSessions.add(sid);
        const row = perSession.get(sid);
        if (row) row.engaged = true;
      }
      social ||= Boolean(click.utm_source) || /instagram|facebook/i.test(click.referrer ?? "");
      handoffs.push({ key: `${id}::${click.product_slug ?? `brand:${click.brand_slug}`}`, at, kind: click.product_slug ? "product" : "brand", visitor: id });
      if (click.brand_slug) bump("brand_click", clean(click.brand_slug));
    }

    const kept = dedupeHandoffs(handoffs);
    let withPageView = 0;
    let bounced = 0;
    for (const session of perSession.values()) {
      if (session.pageViews < 1) continue;
      withPageView += 1;
      if (session.pageViews === 1 && !session.engaged) bounced += 1;
    }

    rows.push({
      tz,
      day,
      visitor_id: clean(id),
      page_views: pageViews,
      meaningful_actions: meaningful,
      session_ids: [...sessions],
      engaged_session_ids: [...engagedSessions],
      first_seen: new Date(first).toISOString(),
      last_seen: new Date(last).toISOString(),
      social,
      impossible_device: impossible,
      linux_chrome: linuxChrome,
      product_views: count.product_view,
      product_clicks: count.product_click,
      impressions: count.product_impression,
      searches: count.search,
      zero_result_searches: count.zero,
      bag_adds: count.add_to_cart,
      brand_visits: kept.filter((item) => item.kind === "brand").length,
      product_visits: kept.filter((item) => item.kind === "product").length,
      checkout_clicks: kept.filter((item) => item.kind === "checkout").length,
      raw_handoffs: handoffs.length,
      outbound_clicks: ck.length,
      sessions_with_page_view: withPageView,
      bounced_sessions: bounced,
      intent_value: Math.round(finite(summarizePurchaseIntent(ck).intentValue) * 100) / 100,
      estimated_value: finite(estimateWeightedValue(ev, ck)),
    });
    for (const [composite, n] of dimCounts) {
      const [kind, key] = composite.split("\u0000");
      dims.push({ tz, day, visitor_id: clean(id), kind: kind as VisitorDayDim["kind"], key, n });
    }
  }
  return { rows, dims };
}

/** True when the visitor-day table exists (migration applied), so the daily job knows whether version 2 is reachable. */
export async function visitorDayTablesReady(): Promise<boolean> {
  if (!hasSupabaseCatalog()) return false;
  try {
    await supabaseRest("analytics_visitor_day?select=day&limit=1", { noStore: true });
    await supabaseRest("analytics_visitor_day_dim?select=day&limit=1", { noStore: true });
    return true;
  } catch {
    return false;
  }
}

async function writeChunks(table: string, conflict: string, items: unknown[]) {
  for (let i = 0; i < items.length; i += WRITE_CHUNK) {
    await supabaseRest(`${table}?on_conflict=${conflict}`, {
      method: "POST",
      body: items.slice(i, i + WRITE_CHUNK),
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  }
}

/**
 * Replaces one stored day. The day's old rows are removed first so a recompute (for example after a
 * visitor is newly flagged and excluded) cannot leave stale visitors or dimension rows behind.
 */
export async function storeVisitorDay(day: string, tz: string, events: SiteEventRow[], clicks: OutboundClickRow[]): Promise<{ visitors: number }> {
  if (!hasSupabaseCatalog()) return { visitors: 0 };
  // Same event types the live "today" read uses (getAnalyticsRowsLight), so a day looks the same whether it
  // was stored overnight or computed live, and matches what the dashboard counted before roll-ups.
  const lightTypes = new Set<string>(LIGHT_EVENT_TYPES);
  const { rows, dims } = buildVisitorDayRows(day, tz, events.filter((event) => lightTypes.has(event.event_type)), clicks);
  const where = `tz=eq.${encodeURIComponent(tz)}&day=eq.${day}`;
  await supabaseRest(`analytics_visitor_day_dim?${where}`, { method: "DELETE", prefer: "return=minimal" });
  await supabaseRest(`analytics_visitor_day?${where}`, { method: "DELETE", prefer: "return=minimal" });
  await writeChunks("analytics_visitor_day", "tz,day,visitor_id", rows);
  await writeChunks("analytics_visitor_day_dim", "tz,day,visitor_id,kind,key", dims);
  return { visitors: rows.length };
}
