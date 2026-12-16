import Link from "next/link";
import { estimateWeightedValue, ESTIMATE_WEIGHTS } from "@/lib/analytics-estimated-value";
import styles from "@/app/admin/admin.module.css";
import { AnalyticsControls } from "@/components/admin/analytics-controls";
import { AnalyticsOverviewChart } from "@/components/admin/analytics-overview-chart";
import { shouldShowComparison } from "@/lib/comparison-trust";
import { getAnalyticsRowsForTab, getAnalyticsRowsLight, type SiteEventRow, type OutboundClickRow } from "@/lib/analytics";
import { analyzeAudience, buildAnalyticsTrend, buildReturningTrend, summarizePurchaseIntent } from "@/lib/analytics-audience";
import { loadAudienceRollup, loadRangeRollup } from "@/lib/analytics-range";
import { loadLiveSalesForRange } from "@/lib/sales";
import { loadCheckoutStarts, type CheckoutStarts } from "@/lib/analytics-store-funnel";
import { supabaseRest } from "@/lib/supabase-rest";
import { CHECKOUT_ROLLOUT_AT_MS, checkoutPhaseWindows, type CheckoutPhaseKey } from "@/lib/analytics-cutover";
import { cacheFriendlySinceMs, timeZoneLabel, ymdToInputValue, easternYmdOf } from "@/lib/date-range";
import { getAdminRange } from "@/lib/admin-range";
import { buildWindowStats, EMPTY_STATS, inWindow, type WindowStats } from "@/lib/analytics-metrics";
import { describeChange, describeFractionChange, lowerIsBetter } from "@/lib/analytics-change";
import { Banner, StatTile } from "@/components/admin/ui";
import { SubmitButton } from "@/components/admin/submit-button";
import { loadAnnotations } from "@/lib/analytics-annotations";
import { addAnnotationAction, deleteAnnotationAction } from "./actions";
import { InfoTip } from "@/components/admin/info-tip";
import { requireUser } from "@/lib/admin-guard";
import { fillTrendFromSnapshots, loadDailySnapshots, type DailySnapshot } from "@/lib/analytics-daily";
import { RetentionChart } from "@/components/admin/retention-chart";
import { retentionSummary, topCounts, unique, metadataNumber, sessionsWith, productPerformance, brandPerformance, filterDemand, searchOpportunities, bagCheckoutPeople } from "@/lib/analytics-tab-calcs";

export const dynamic = "force-dynamic";

const ANALYTICS_TABS = [
  { key: "overview", label: "Overview" },
  { key: "audience", label: "Audience" },
  { key: "discovery", label: "Discovery & search" },
  { key: "commerce", label: "Cart & checkout" },
  { key: "catalog", label: "Products & brands" },
  { key: "health", label: "Tracking health" },
] as const;
type AnalyticsTab = (typeof ANALYTICS_TABS)[number]["key"];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function percent(value: number, total: number) {
  return total ? `${((value / total) * 100).toFixed(1)}%` : "0.0%";
}

function rate(value: number, total: number) {
  return total > 0 ? percent(value, total) : "—";
}

type CheckoutPhaseSummary = {
  key: CheckoutPhaseKey;
  startMs: number;
  endMs: number;
  stats: WindowStats;
  addToCartSessions: number;
  checkoutStarts: CheckoutStarts | null;
  paidOrders: number | null;
};

async function loadPaidOrdersForWindow(startMs: number, endMs: number): Promise<number | null> {
  try {
    const rows = await supabaseRest<Array<{ id: string }>>(
      `orders?select=id&status=eq.paid&is_test=eq.false&placed_at=gte.${encodeURIComponent(new Date(startMs).toISOString())}&placed_at=lt.${encodeURIComponent(new Date(endMs).toISOString())}&limit=10000`,
      { noStore: true },
    );
    return rows.length;
  } catch (error) {
    console.warn("Street phase order count unavailable", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * The release day contains two different storefront funnels. Read just the
 * two bounded windows so the dashboard can show rates without mixing the old
 * brand hand-off flow into the native checkout flow.
 */
async function loadCheckoutPhaseSplit(range: { startMs: number; endMs: number }): Promise<CheckoutPhaseSummary[] | null> {
  const phases = checkoutPhaseWindows(range.startMs, range.endMs);
  if (phases.length !== 2) return null;
  return Promise.all(phases.map(async (phase) => {
    const [rows, checkoutStarts, paidOrders] = await Promise.all([
      getAnalyticsRowsLight(new Date(phase.startMs).toISOString(), new Date(phase.endMs).toISOString()),
      loadCheckoutStarts(phase.startMs, phase.endMs),
      loadPaidOrdersForWindow(phase.startMs, phase.endMs),
    ]);
    const audience = analyzeAudience(rows.events, rows.clicks);
    const addToCartSessions = new Set(rows.events
      .filter((event) => event.event_type === "add_to_cart" && Boolean(event.anonymous_user_id && audience.likelyHumanIds.has(event.anonymous_user_id)) && event.session_id)
      .map((event) => event.session_id as string)).size;
    return { ...phase, stats: buildWindowStats(rows.events, rows.clicks), addToCartSessions, checkoutStarts, paidOrders };
  }));
}

function phaseLabel(key: CheckoutPhaseKey) {
  return key === "before" ? "Before checkout fix" : "After checkout fix";
}

function statsFromDailySnapshot(snapshot: DailySnapshot): WindowStats {
  return {
    ...EMPTY_STATS,
    visitors: snapshot.visitors,
    recordedVisitors: snapshot.recordedVisitors,
    engagedSessions: snapshot.engagedSessions,
    engagedVisitors: snapshot.engagedVisitors,
    sessions: snapshot.sessions,
    bounceRate: snapshot.bounceRate,
    pageViews: snapshot.pageViews,
    productViews: snapshot.productViews,
    productClicks: snapshot.productClicks,
    impressions: snapshot.impressions,
    searches: snapshot.searches,
    zeroResultSearches: snapshot.zeroResultSearches,
    bagAdds: snapshot.bagAdds,
    handoffs: { ...EMPTY_STATS.handoffs, total: snapshot.outboundClicks, highIntent: snapshot.highIntentClicks, rawTotal: snapshot.rawOutboundClicks },
    shoppers: snapshot.outboundShoppers,
    intentValue: snapshot.intentValue,
  };
}

function intentFromDailySnapshot(snapshot: DailySnapshot) {
  return { outboundClicks: snapshot.rawOutboundClicks, uniqueShoppers: snapshot.outboundShoppers, uniqueSessions: 0, uniqueProducts: 0, intentValue: snapshot.intentValue, pricedClicks: 0, topProducts: [] as Array<{ key: string; title: string; brand: string; clicks: number; shoppers: number; intentValue: number }> };
}

function dailyTrend(snapshot: DailySnapshot, day: string) {
  return [{ key: day, label: day, visitors: snapshot.visitors, recordedVisitors: snapshot.recordedVisitors, sessions: snapshot.sessions, outboundClicks: snapshot.outboundClicks, intentValue: snapshot.intentValue }];
}

function sourceLabel(event: SiteEventRow) {
  if (event.utm_source) return event.utm_campaign ? `${event.utm_source} · ${event.utm_campaign}` : event.utm_source;
  if (!event.referrer) return "Direct / unknown";
  try { return new URL(event.referrer).hostname.replace(/^www\./, ""); } catch { return "Direct / unknown"; }
}

async function CampaignCoverage({ startMs, endMs }: { startMs: number; endMs: number }) {
  const data = await (await import("@/lib/supabase-rest")).supabaseRest<{
    views: number; tagged: number; complete: number;
    campaigns: { source: string | null; medium: string | null; campaign: string | null; views: number }[];
  }>("rpc/admin_campaign_coverage", {
    method: "POST", noStore: true,
    body: { p_start: new Date(startMs).toISOString(), p_end: new Date(endMs).toISOString() },
  }).catch(() => null);
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}><h2>Campaign tags</h2></div>
      {!data ? <p>Campaign data unavailable. Reload to try again.</p> : <>
        <p>{data.tagged.toLocaleString()} of {data.views.toLocaleString()} page views included at least one campaign tag. {data.complete.toLocaleString()} included all three.</p>
        {data.tagged === data.complete && data.tagged > 0 ? null : <p className={styles.rowMeta}>Use utm_source, utm_medium and utm_campaign together on campaign links. A dash means the tag was missing.</p>}
        {data.campaigns.length > 0 && <div className="u-scroll-x"><table className={styles.table}>
          <thead><tr><th>Source</th><th>Medium</th><th>Campaign</th><th>Page views</th></tr></thead>
          <tbody>{data.campaigns.map(row => <tr key={JSON.stringify([row.source, row.medium, row.campaign])}>
            <td>{row.source || "—"}</td><td>{row.medium || "—"}</td><td>{row.campaign || "—"}</td><td>{row.views.toLocaleString()}</td>
          </tr>)}</tbody>
        </table></div>}
      </>}
    </section>
  );
}

function Metric({ label, value, note, featured = false }: { label: string; value: string | number; note?: string; featured?: boolean }) {
  return (
    <div className={styles.analyticsMetricCard} data-featured={featured}>
      <p>{value}</p>
      <span>{label}</span>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function CountTable({ title, rows, first = "Name", second = "Count" }: { title: string; rows: Array<[string, number]>; first?: string; second?: string }) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}><h2>{title}</h2></div>
      {rows.length ? (
        <table className={styles.table}>
          <thead><tr><th>{first}</th><th>{second}</th></tr></thead>
          <tbody>{rows.map(([name, count]) => <tr key={name}><td>{name}</td><td>{count.toLocaleString()}</td></tr>)}</tbody>
        </table>
      ) : <p className={styles.rowMeta}>No data yet.</p>}
    </div>
  );
}

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string; start?: string; end?: string; days?: string; compare?: string; tab?: string; annotationError?: string }> }) {
  await requireUser();
  const params = await searchParams;
  // The date range comes from the global picker in the top bar (URL params, then the saved cookie).
  const rangeInfo = await getAdminRange(params);
  const tab: AnalyticsTab = ANALYTICS_TABS.some((item) => item.key === params.tab) ? (params.tab as AnalyticsTab) : "overview";
  const needsOverview = tab === "overview";
  // Overview renders the selected range only. The 90-day history is needed
  // by the Audience retention view, not by the main dashboard.
  const needsAudience = tab === "audience";
  const needsDiscovery = tab === "discovery";
  const orderCounts = needsDiscovery ? await (await import("@/lib/supabase-rest")).supabaseRest<{
    added: number; started: number; orders: number; seen: number; converted: number;
  }>("rpc/discovery_order_counts", {
    method: "POST", noStore: true,
    body: { p_start: new Date(rangeInfo.startMs).toISOString(), p_end: new Date(rangeInfo.endMs).toISOString() },
  }).catch(() => null) : null;
  const needsCommerce = tab === "commerce";
  const needsCatalog = tab === "catalog";
  const needsHealth = tab === "health";
  const tabHref = (key: AnalyticsTab) => {
    const query = new URLSearchParams();
    for (const name of ["range", "start", "end", "compare"] as const) if (params[name]) query.set(name, params[name] as string);
    if (key !== "overview") query.set("tab", key);
    const text = query.toString();
    return text ? `/admin/analytics?${text}` : "/admin/analytics";
  };

  const now = Date.now();
  // Retention and "all traffic" comparisons below need at least 90 days of
  // history, but only the Audience view uses those all-history datasets.
  // Overview and the other tabs need the selected window and its comparison
  // window only; avoid pulling an unnecessary 90-day raw-event slice.
  const windowStartMs = Math.min(rangeInfo.startMs, rangeInfo.compare?.startMs ?? rangeInfo.startMs);
  const historyDays = needsAudience
    ? Math.max(90, Math.ceil((now - windowStartMs) / 86_400_000) + 1)
    : Math.ceil((now - windowStartMs) / 86_400_000) + 1;
  const since = new Date(cacheFriendlySinceMs(now - historyDays * 86_400_000)).toISOString();
  // A completed one-day Overview can be served entirely from the compact daily
  // rollup. This is the common Yesterday view and avoids loading raw events at
  // request time. Detailed tabs continue to use the raw loader.
  // Audience reads the per-visitor daily roll-up in SQL (one small query per panel) instead of up to 90 days of raw
  // events cut off at 50,000 rows. It falls back to the raw read when the roll-up cannot answer exactly.
  // Yesterday and Today on Audience used to read 90 days of raw events just to find returning visitors and retention, which
  // hit the 50,000-row cap (banner, a 90-day panel far too low, comparison hidden). The SQL roll-up answers a single day
  // exactly, so Audience uses it for single-day ranges too; its per-hour chart becomes one daily bar.
  const audienceRange = needsAudience && rangeInfo.hourly ? { ...rangeInfo, hourly: false } : rangeInfo;
  const [audienceLoad, audienceCompare] = (needsAudience || needsOverview || needsDiscovery || needsCommerce || needsCatalog || needsHealth) && !audienceRange.hourly
    ? await Promise.all([
        loadAudienceRollup(audienceRange, now, { discovery: needsDiscovery, commerce: needsCommerce, catalog: needsCatalog, health: needsHealth }),
        audienceRange.compare ? loadRangeRollup({ ...audienceRange, startMs: audienceRange.compare.startMs, endMs: audienceRange.compare.endMs, startDateInput: audienceRange.compare.startDateInput, endDateInput: audienceRange.compare.endDateInput }, now, true) : Promise.resolve(null),
      ])
    : [null, null];
  // Real sales exist only once orders are recorded; until then this is null and the pre-sale tiles stay as they are.
  const liveSales = await loadLiveSalesForRange(rangeInfo);
  const checkoutStarts = needsOverview || needsCommerce ? await loadCheckoutStarts(rangeInfo.startMs, rangeInfo.endMs) : null;
  const checkoutPhaseSplit = needsOverview || needsCommerce ? await loadCheckoutPhaseSplit(rangeInfo) : null;
  const rolloutTimeLabel = new Intl.DateTimeFormat("en-US", { timeZone: rangeInfo.timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(CHECKOUT_ROLLOUT_AT_MS));
  const phaseTimeFormat = new Intl.DateTimeFormat("en-US", { timeZone: rangeInfo.timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const phaseWindowLabel = (phase: CheckoutPhaseSummary) => `${phaseTimeFormat.format(new Date(phase.startMs))} – ${phaseTimeFormat.format(new Date(phase.endMs))}`;
  const rollupOnly = needsOverview && !audienceLoad && !rangeInfo.hourly && rangeInfo.startDateInput === rangeInfo.endDateInput && rangeInfo.endMs <= now;
  const rollupPromise = rollupOnly
    ? Promise.all([
        loadDailySnapshots(rangeInfo.timeZone, rangeInfo.startDateInput, rangeInfo.endDateInput),
        rangeInfo.compare ? loadDailySnapshots(rangeInfo.timeZone, rangeInfo.compare.startDateInput, rangeInfo.compare.endDateInput) : Promise.resolve({ snapshots: [], available: false }),
      ])
    : Promise.resolve([{ snapshots: [], available: false }, { snapshots: [], available: false }] as const);
  // Chart annotations are only rendered on Overview. Avoid an extra admin-state
  // read for the other tabs, which only need the analytics rows themselves.
  const annotationsPromise = needsOverview ? loadAnnotations() : Promise.resolve({ items: [], available: false });
  // Overview only needs the compact projection used by Home. Detailed tabs
  // retain the full row shape for metadata-heavy tables and diagnostics.
  const rowsPromise = rollupOnly || audienceLoad ? Promise.resolve({ events: [] as SiteEventRow[], clicks: [] as OutboundClickRow[], truncated: false }) : needsOverview ? getAnalyticsRowsLight(since) : getAnalyticsRowsForTab(since, tab as Exclude<AnalyticsTab, "overview">);
  const [[{ snapshots: rollupRows, available: rollupsAvailable }, compareRollup], rawRows, annotations] = await Promise.all([rollupPromise, rowsPromise, annotationsPromise]);
  const rollupCurrent = rollupsAvailable && rollupRows.length === 1 ? rollupRows[0] : null;
  const rollupCompare = compareRollup.available && compareRollup.snapshots.length === 1 ? compareRollup.snapshots[0] : null;
  const usingRollup = Boolean(rollupCurrent);
  const fallbackRows = rollupOnly && !rollupCurrent ? await getAnalyticsRowsLight(since) : rawRows;
  const { events: allEvents, clicks: allOutboundClicks, truncated } = fallbackRows;
  // A failed read returns no rows; say so instead of letting the empty result read as "zero traffic" (audit D2).
  const dataFailed = Boolean((fallbackRows as { failed?: boolean }).failed);
  const notesInRange = annotations.items.filter((note) => note.date >= rangeInfo.startDateInput && note.date <= rangeInfo.endDateInput);
  const rawEvents = allEvents.filter((event) => {
    const at = new Date(event.created_at).getTime();
    return at >= rangeInfo.startMs && at < rangeInfo.endMs;
  });
  const rawOutboundClicks = allOutboundClicks.filter((click) => {
    const at = new Date(click.created_at).getTime();
    return at >= rangeInfo.startMs && at < rangeInfo.endMs;
  });

  const stats = audienceLoad ? audienceLoad.range.stats : rollupCurrent ? statsFromDailySnapshot(rollupCurrent) : buildWindowStats(rawEvents, rawOutboundClicks);
  const compareStats = audienceLoad ? (audienceCompare ? audienceCompare.stats : null) : rollupCompare ? statsFromDailySnapshot(rollupCompare) : rangeInfo.compare
    ? buildWindowStats(inWindow(allEvents, rangeInfo.compare.startMs, rangeInfo.compare.endMs), inWindow(allOutboundClicks, rangeInfo.compare.startMs, rangeInfo.compare.endMs))
    : null;
  const audience = audienceLoad ? { ...audienceLoad.range.audience, likelyHumanIds: new Set<string>(), suspectedIds: new Set<string>() } : rollupCurrent ? { recordedVisitors: rollupCurrent.recordedVisitors, likelyHumanVisitors: rollupCurrent.visitors, socialVisitors: 0, engagedVisitors: rollupCurrent.engagedVisitors, suspectedAutomatedVisitors: 0, unqualifiedBounces: 0, likelyHumanIds: new Set<string>(), suspectedIds: new Set<string>() } : analyzeAudience(rawEvents, rawOutboundClicks);
  const allAudience = needsAudience && !audienceLoad ? analyzeAudience(allEvents, allOutboundClicks) : null;
  const events = rawEvents.filter((event) => Boolean(event.anonymous_user_id && audience.likelyHumanIds.has(event.anonymous_user_id)));
  const outboundClicks = rawOutboundClicks.filter((click) => Boolean(click.anonymous_user_id && audience.likelyHumanIds.has(click.anonymous_user_id)));
  const allQualifiedEvents = allAudience ? allEvents.filter((event) => Boolean(event.anonymous_user_id && allAudience.likelyHumanIds.has(event.anonymous_user_id))) : [];

  const discovery = audienceLoad?.discovery ?? null;
const sessions = audienceLoad ? audienceLoad.range.stats.sessions : unique(events.map((event) => event.session_id));
  const visitors = audience.likelyHumanVisitors;
  const productViews = audienceLoad ? audienceLoad.range.stats.productViews : events.filter((event) => event.event_type === "product_view").length;
  const impressions = audienceLoad ? audienceLoad.range.stats.impressions : events.filter((event) => event.event_type === "product_impression").length;
  const productClicks = audienceLoad ? audienceLoad.range.stats.productClicks : events.filter((event) => event.event_type === "product_click").length;
  const searches = events.filter((event) => event.event_type === "search");
  const zeroResultSearches = audienceLoad ? audienceLoad.range.stats.zeroResultSearches : searches.filter((event) => event.results_count === 0).length;
  const productViewSessions = discovery ? discovery.productViewSessions : sessionsWith(events, (event) => event.event_type === "product_view");
  const searchSessions = discovery ? discovery.searchSessions : sessionsWith(events, (event) => event.event_type === "search");
  const engagedSessions = new Set([
    ...events.filter((event) => ["search", "filter_applied", "product_view"].includes(event.event_type)).map((event) => event.session_id).filter(Boolean),
    ...outboundClicks.map((click) => click.session_id).filter(Boolean),
  ]).size;

  const intent = audienceLoad ? { ...summarizePurchaseIntent([]), intentValue: audienceLoad.range.stats.intentValue, uniqueShoppers: audienceLoad.range.stats.shoppers, uniqueSessions: audienceLoad.discovery?.outboundSessions ?? 0 } : rollupCurrent ? intentFromDailySnapshot(rollupCurrent) : summarizePurchaseIntent(outboundClicks);
  const estimatedValue = audienceLoad ? audienceLoad.range.estimatedValue : rollupCurrent ? rollupCurrent.estimatedValue : estimateWeightedValue(events, outboundClicks);
  const weightsNote = `Weighted: click ${ESTIMATE_WEIGHTS.click * 100}% · bag ${ESTIMATE_WEIGHTS.bag * 100}% · checkout ${ESTIMATE_WEIGHTS.checkout * 100}%`;
  const commerce = audienceLoad?.commerce ?? null;
  const addToCartEvents = needsCommerce && !commerce ? events.filter((event) => event.event_type === "add_to_cart") : [];
  const addToCartBlockedEvents = needsCommerce && !commerce ? events.filter((event) => event.event_type === "add_to_cart_blocked") : [];
  const checkoutClickEvents = needsCommerce && !commerce ? events.filter((event) => event.event_type === "cart_checkout_click") : [];
  const addToCartSessions = commerce ? commerce.bagAddSessions : needsCommerce ? sessionsWith(events, (event) => event.event_type === "add_to_cart") : 0;
  const checkoutClickSessions = commerce ? commerce.checkoutSessions : needsCommerce ? sessionsWith(events, (event) => event.event_type === "cart_checkout_click") : 0;
  const checkoutClickShoppers = commerce ? commerce.checkoutShoppers : unique(checkoutClickEvents.map((event) => event.anonymous_user_id));
  const checkoutValuedIntent = new Set<string>();
  let checkoutIntentValue = 0;
  for (const event of checkoutClickEvents) {
    const subtotal = metadataNumber(event, "subtotal") ?? 0;
    const key = `${event.session_id ?? event.anonymous_user_id ?? "unknown"}::${event.brand_slug ?? "unknown"}`;
    if (subtotal > 0 && !checkoutValuedIntent.has(key)) {
      checkoutValuedIntent.add(key);
      checkoutIntentValue += subtotal;
    }
  }
  const checkoutByBrand = commerce ? commerce.checkoutByBrand : needsCommerce ? topCounts(checkoutClickEvents.map((event) => event.brand_slug), 12) : [];
  const addToCartByBrand = commerce ? commerce.addByBrand : needsCommerce ? topCounts(addToCartEvents.map((event) => event.brand_slug), 12) : [];
  // Only Overview renders the time-series chart. The other tabs should not
  // spend CPU building chart points they will immediately discard.
  let trend = audienceLoad ? audienceLoad.range.trend : rollupCurrent
    ? dailyTrend(rollupCurrent, rollupCurrent.day)
    : needsOverview
    ? buildAnalyticsTrend(rawEvents, rawOutboundClicks, { startMs: rangeInfo.startMs, endMs: rangeInfo.endMs, hourly: rangeInfo.hourly }, audience.likelyHumanIds, rangeInfo.timeZone)
    : [];
  let trendFromRollups = 0;
  if (needsOverview && truncated && !rangeInfo.hourly && allEvents.length) {
    // More traffic than we can load: days before the oldest loaded event come from the daily roll-ups.
    const oldestLoadedMs = allEvents.reduce((min, event) => Math.min(min, Date.parse(event.created_at)), Number.POSITIVE_INFINITY);
    const rollups = await loadDailySnapshots(rangeInfo.timeZone, ymdToInputValue(easternYmdOf(rangeInfo.startMs, rangeInfo.timeZone)), ymdToInputValue(easternYmdOf(rangeInfo.endMs - 1, rangeInfo.timeZone)));
    const filled = fillTrendFromSnapshots(trend, rollups.snapshots, Number.isFinite(oldestLoadedMs) ? oldestLoadedMs : null, rangeInfo.timeZone);
    trend = filled.points;
    trendFromRollups = filled.filled;
  }
  // When the raw rows were cut at the cap, the oldest rows (the comparison period) are the ones missing, so a percentage against them would be wildly wrong. Hide it instead.
  const compareTrusted = shouldShowComparison({ truncated, usingRollup: Boolean(rollupCompare || audienceCompare) });
  const compareChange = (pick: (value: typeof stats) => number) => (compareStats && compareTrusted ? describeChange(pick(stats), pick(compareStats)) : undefined);
  const topSources = audienceLoad ? audienceLoad.audience.sources : needsOverview || needsAudience ? topCounts(events.filter((event) => event.event_type === "page_view").map(sourceLabel), 12) : [];
  const topSearches = discovery ? discovery.topSearches : needsDiscovery ? topCounts(searches.map((event) => event.query?.toLowerCase().trim()), 12) : [];
  const zeroSearches = discovery ? discovery.zeroSearches : needsDiscovery ? topCounts(searches.filter((event) => event.results_count === 0).map((event) => event.query?.toLowerCase().trim()), 12) : [];
  const topCategories = discovery ? discovery.topCategories : needsDiscovery ? topCounts(events.filter((event) => event.event_type === "category_view" || event.event_type === "product_view").map((event) => event.street_category ?? event.street_group), 12) : [];
  const topBrands = commerce ? commerce.outboundByBrand : needsCommerce ? topCounts(outboundClicks.map((click) => click.brand_slug), 12) : [];
  const topComponents = discovery ? discovery.topComponents : needsDiscovery ? topCounts([...events.map((event) => event.source_component), ...outboundClicks.map((click) => click.source_component)], 12) : [];
  const devices = audienceLoad ? audienceLoad.audience.devices : needsOverview || needsAudience ? topCounts(events.filter((event) => event.event_type === "page_view").map((event) => event.device_type), 5) : [];
  const sorts = discovery ? discovery.sorts : needsDiscovery ? topCounts(events.filter((event) => event.event_type === "sort_changed").map((event) => typeof event.metadata?.sort === "string" ? event.metadata.sort : null), 10) : [];
  const filters = discovery ? discovery.filters : needsDiscovery ? filterDemand(events) : [];
  const catalog = audienceLoad?.catalog ?? null;
  const products = discovery ? discovery.products : catalog ? catalog.products : needsDiscovery || needsCatalog ? productPerformance(events, outboundClicks) : [];
  const brands = catalog ? catalog.brands : needsCatalog ? brandPerformance(events, outboundClicks) : [];
  const retention = audienceLoad ? audienceLoad.audience.retention : needsAudience ? retentionSummary(allQualifiedEvents) : { total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [] as Array<[string, { visitors: number; returned: number }]> };
  const returningRange = audienceLoad ? audienceLoad.audience.returning : needsAudience
    ? buildReturningTrend(allEvents, { startMs: rangeInfo.startMs, endMs: rangeInfo.endMs, hourly: rangeInfo.hourly }, audience.likelyHumanIds, rangeInfo.timeZone)
    : { rangeNew: 0, rangeReturning: 0, points: [] };
  const searchGaps = discovery ? discovery.searchGaps : needsDiscovery ? searchOpportunities(events) : [];
  const weakDiscovery = products.filter((row) => row.impressions >= 10 && row.clicks / row.impressions < 0.05).slice(0, 15);
  const weakConversion = products.filter((row) => row.views >= 3 && row.outbound === 0).sort((a, b) => b.views - a.views).slice(0, 15);
  const health = audienceLoad?.health ?? null;
  const technicalEvents = health ? (health.techRecent as unknown as SiteEventRow[]) : needsHealth ? events.filter((event) => ["javascript_error", "unhandled_rejection", "broken_image", "admin_render_error"].includes(event.event_type)) : [];
  const performanceEvents = needsHealth ? events.filter((event) => event.event_type === "page_performance") : [];
  const averageLoad = health ? health.avgLoadMs : performanceEvents.length ? Math.round(performanceEvents.reduce((sum, event) => sum + (metadataNumber(event, "loadMs") ?? 0), 0) / performanceEvents.length) : 0;
  const technicalCount = health ? health.techCount : technicalEvents.length;
  const performanceCount = health ? health.perfCount : performanceEvents.length;
  const searchCount = audienceLoad ? audienceLoad.range.stats.searches : searches.length;
  const outboundRaw = audienceLoad ? audienceLoad.range.stats.handoffs.rawTotal : intent.outboundClicks;
  const slowPages = health ? health.slowCount : performanceEvents.filter((event) => (metadataNumber(event, "loadMs") ?? 0) >= 3000).length;
  // Shopper funnel: distinct people who reached each step in the selected range.
  const funnel = needsOverview ? (() => {
    const sqlFunnel = audienceLoad ? audienceLoad.funnel : null;
const peopleWho = (type: string) => sqlFunnel ? (type === "product_view" ? sqlFunnel.productViewers : sqlFunnel.bagAdders) : unique(events.filter((event) => event.event_type === type).map((event) => event.anonymous_user_id));
    return [
      { label: "Visited Street", people: visitors, note: "Likely-human visitors" },
      { label: "Looked at a product", people: peopleWho("product_view"), note: "Opened a product page" },
      { label: "Added to cart", people: peopleWho("add_to_cart"), note: "Put an item in the cart" },
      { label: "Started checkout", people: checkoutStarts ? checkoutStarts.people : 0, note: checkoutStarts ? "Opened Street's checkout" : "Unknown: the event log could not be read" },
      { label: "Paid an order", people: liveSales ? liveSales.orders : 0, note: "Paid orders (not people)" },
      ...(intent.uniqueShoppers > 0 ? [{ label: "Sent to a brand's website (old way)", people: intent.uniqueShoppers, note: "From before Street sold products itself" }] : []),
    ];  })() : [];

  return (
    <div className={styles.analyticsDashboard}>
      <div className={styles.analyticsPageHead}>
        <div>
          <h1 className={styles.title}>Analytics overview</h1>
          <p className={styles.subtitle}>Visitors, shopping activity and how many become orders. <a href="/admin/analytics/flagged">Flagged visitors</a> are left out.</p>
        </div>
      </div>
      <div className={styles.analyticsIntro}>
        <div>
          <p className={styles.analyticsEyebrow}>Decision workspace</p>
          <h2>Understand what shoppers are doing.</h2>
          <p>Start with the headline numbers, then drill into audience, discovery, cart and checkout, products, or tracking health.</p>
        </div>
        <span className={styles.analyticsLive}><span aria-hidden="true" />Live tracking</span>
      </div>
      <p className={styles.rowMeta}>
        {rangeInfo.label} · {rangeInfo.startDateInput === rangeInfo.endDateInput ? rangeInfo.startDateInput : `${rangeInfo.startDateInput} to ${rangeInfo.endDateInput}`} · {timeZoneLabel(rangeInfo.timeZone)}
        {rangeInfo.compare ? ` · vs ${rangeInfo.compare.label}` : ""}. Change the range with the date picker in the top bar.
      </p>
      {dataFailed ? <Banner tone="warn">Unable to load analytics data right now. The numbers below are missing, not zero. Reload in a minute; if this keeps happening, check the database connection.</Banner> : null}{truncated ? <Banner tone="warn">There is more traffic than the dashboard can load at once, so the oldest events are left out and totals for long ranges may be low. {trendFromRollups ? `The day-by-day chart uses the daily summaries for ${trendFromRollups} older day${trendFromRollups === 1 ? "" : "s"}, so it is complete. ` : ""}{rangeInfo.compare && !compareTrusted ? "Change versus the previous period is hidden because that period is not fully loaded. " : ""}Pick a shorter range for exact numbers.</Banner> : null}

      <div className="u-mt-14"><AnalyticsControls range={rangeInfo.key} start={rangeInfo.startDateInput} end={rangeInfo.endDateInput} /></div>
      <Banner tone="info">Checkout fix cutoff: {rolloutTimeLabel}. Data before this time may include checkout sessions where the Delivery or Stripe fields did not load, so treat pre-cutoff checkout and purchase rates as diagnostic only. Use the <strong>Before checkout fix</strong> and <strong>After checkout fix</strong> rows on Cart &amp; checkout to compare periods fairly.</Banner>

      <div className={styles.analyticsSummaryHead}><div><p className={styles.analyticsEyebrow}>Summary</p><h2>Performance at a glance</h2></div><span className={styles.sectionHint}>Qualified traffic only</span></div>
      <div className="adm-tiles u-my-18">
        {liveSales ? <StatTile emphasis="primary" label="Net sales" value={money.format(liveSales.netSales)} note={`${liveSales.orders.toLocaleString()} orders · average order ${money.format(liveSales.averageOrderValue)} · gross ${money.format(liveSales.grossSales)}`} /> : null}
        <StatTile label="Orders" value={(liveSales?.orders ?? 0).toLocaleString()} note="Paid orders in this range" />
        <StatTile label="Conversion rate" value={percent(liveSales?.orders ?? 0, stats.sessions)} note="Paid orders per session" />
        <StatTile label="Started checkout" value={checkoutStarts ? checkoutStarts.people.toLocaleString() : "Unknown"} note={checkoutStarts ? "People who opened checkout" : "The event log could not be read"} />        <StatTile label="Visitors" metric="visitors" value={stats.visitors.toLocaleString()} change={compareChange((v) => v.visitors)} note={`${stats.recordedVisitors.toLocaleString()} raw browser IDs`} />
        <StatTile label="Sessions" metric="sessions" value={stats.sessions.toLocaleString()} change={compareChange((v) => v.sessions)} note={`${percent(stats.engagedSessions, stats.sessions)} engaged`} />
        <StatTile label="Bounce rate" metric="bounceRate" value={stats.bounceRate === null ? "—" : `${(stats.bounceRate * 100).toFixed(1)}%`} change={compareStats ? lowerIsBetter(describeFractionChange(stats.bounceRate, compareStats.bounceRate)) : undefined} />
      </div>


      <nav className="adm-tabs" aria-label="Analytics views">
        {ANALYTICS_TABS.map((item) => (
          <Link key={item.key} href={tabHref(item.key)} className="adm-tab" aria-current={tab === item.key ? "page" : undefined}>{item.label}</Link>
        ))}
      </nav>

      {tab === "overview" ? (
        <>
      <AnalyticsOverviewChart points={trend} annotations={annotations.items} />

      {usingRollup ? (
        <Banner tone="info">This completed-day Overview is served from precomputed analytics for a fast response. Open Audience, Discovery &amp; search, Cart &amp; checkout, Products &amp; brands, or Tracking health for detailed drill-downs.</Banner>
      ) : (
        <>

      <section className="adm-card u-mt-14" aria-labelledby="notes-title">
        <div className="adm-card-head"><h2 id="notes-title">Notes on this chart</h2><span className={styles.rowMeta}>Mark launches, drops or outages so spikes make sense later.</span></div>
        {params.annotationError ? <p className={styles.noticeError}>{params.annotationError}</p> : null}
        {!annotations.available ? (
          <p className={styles.rowMeta}>Chart notes switch on after the <code>20261014_admin_state</code> database migration is applied.</p>
        ) : (
          <>
            <form action={addAnnotationAction} className="adm-note-form">
              <input type="hidden" name="return_to" value={tabHref("overview")} />
              <label>Date<input type="date" name="date" defaultValue={rangeInfo.endDateInput} required /></label>
              <label className="adm-note-text">Note<input type="text" name="text" maxLength={80} placeholder="e.g. Broken Planet drop" required /></label>
              <SubmitButton pendingText="Adding…" className="adm-btn" data-size="sm">Add note</SubmitButton>
            </form>
            {notesInRange.length ? (
              <ul className="adm-notes">
                {notesInRange.map((note) => (
                  <li key={note.id}>
                    <span className="adm-notes-date">{note.date}</span>
                    <span>{note.text}</span>
                    <form action={deleteAnnotationAction}>
                      <input type="hidden" name="id" value={note.id} />
                      <input type="hidden" name="return_to" value={tabHref("overview")} />
                      <SubmitButton pendingText="…" className="adm-btn" data-variant="ghost" data-size="sm" aria-label={`Delete note ${note.text}`}>Delete</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            ) : <p className={`${styles.rowMeta} u-mt-8`}>No notes in this date range.</p>}
          </>
        )}
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <div>
            <h2>Shopper funnel</h2>
            <p className={styles.rowMeta}>How many people reached each step in {rangeInfo.label.toLowerCase()}. Each step counts the people who got that far.</p>
          </div>
        </div>
        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
          {funnel.map((step) => {
            const width = visitors > 0 ? Math.max(1.5, Math.min(100, (step.people / visitors) * 100)) : 0;
            return (
              <div key={step.label} style={{ display: "grid", gridTemplateColumns: "minmax(150px,220px) 1fr 140px", gap: 12, alignItems: "center" }}>
                <div><strong style={{ fontSize: 14 }}>{step.label}</strong><div className={styles.rowMeta}>{step.note}</div></div>
                <div style={{ background: "rgba(16,16,16,.07)", height: 14 }} role="img" aria-label={`${step.label}: ${step.people} people, ${percent(step.people, visitors)} of visitors`}>
                  <div style={{ width: `${width}%`, height: "100%", background: "#2a78d6" }} />
                </div>
                <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}><strong>{step.people.toLocaleString()}</strong> <span className={styles.rowMeta}>{percent(step.people, visitors)}</span></div>
              </div>
            );
          })}
        </div>
      </section>

      <section className={styles.analyticsQualityCard}>
        <div className={styles.analyticsQualityHead}>
          <div>
            <p className={styles.analyticsEyebrow}>Traffic confidence</p>
            <h2>What Street counts as a visitor</h2>
          </div>
          <p>The overview uses a conservative likely-human count. It keeps social, repeat, and engaged visitors while separating impossible device signatures and passive direct visits shorter than 15 seconds.</p>
        </div>
        <div className={styles.analyticsQualityGrid}>
          <Metric label="Recorded browser IDs" value={audience.recordedVisitors} />
          <Metric label="Likely human" value={audience.likelyHumanVisitors} />
          <Metric label="Social visitors" value={audience.socialVisitors} />
          <Metric label="Engaged visitors" value={audience.engagedVisitors} />
          <Metric label="Suspected automated" value={audience.suspectedAutomatedVisitors} />
          <Metric label="Unqualified short bounces" value={audience.unqualifiedBounces} />
        </div>
      </section>

      {intent.outboundClicks > 0 ? (
      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <div><h2>Older brand hand-offs</h2><p className={styles.rowMeta}>From before Street sold products itself: shoppers who clicked through to a brand&apos;s own site. Intent value adds a product&apos;s listed price once per shopper session and product. It is not revenue.</p></div>
        </div>
        <div className={styles.analyticsDetailGrid}>
          <Metric label="Outbound click rows (before de-duplication, product and brand links only)" value={intent.outboundClicks} />
          <Metric label="Unique shoppers" value={intent.uniqueShoppers} />
          <Metric label="Unique intent sessions" value={intent.uniqueSessions} />
          <Metric label="Products with intent" value={intent.uniqueProducts} />
          <Metric label="Priced intent clicks" value={intent.pricedClicks} />
          <Metric label="Intent value" value={money.format(intent.intentValue)} />
          <Metric label="Estimated value" value={money.format(estimatedValue)} note={weightsNote} />
        </div>
        <p className={`${styles.rowMeta} u-mt-10`}>Estimated value weights each shopper + product by the furthest step they reached (clicked through, added to cart, clicked checkout). The percentages are rough industry rules of thumb, not measured conversion rates — adjust them in lib/analytics-estimated-value.ts once brands share real sales.</p>
        {intent.topProducts.length ? (
          <div className="u-scroll-x u-mt-18">
            <table className={styles.table}>
              <thead><tr><th>Product</th><th>Brand</th><th>Outbound clicks</th><th>Shoppers</th><th>Intent value</th></tr></thead>
              <tbody>{intent.topProducts.map((row) => <tr key={row.key}><td>{row.title}</td><td>{row.brand}</td><td>{row.clicks}</td><td>{row.shoppers}</td><td>{money.format(row.intentValue)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className={`${styles.rowMeta} u-mt-16`}>No qualified outbound product clicks in this period yet.</p>}
      </section>
      ) : null}
        </>
      )}
        </>
      ) : null}

      {tab === "audience" ? (
        <>
      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <div>
            <h2>Returning visitors</h2>
            <p className={styles.rowMeta}>{rangeInfo.label} · Eastern Time. A visitor counts as returning if we had also seen their browser before the start of this range (history goes back about 90 days).</p>
          </div>
        </div>
        <div className={styles.analyticsDetailGrid}>
          <Metric label="Visitors in this range" value={returningRange.rangeNew + returningRange.rangeReturning} note="Likely-human, counted once each" />
          <Metric label="Returning" value={returningRange.rangeReturning} note={`${percent(returningRange.rangeReturning, returningRange.rangeNew + returningRange.rangeReturning)} had visited before`} />
          <Metric label="First-time" value={returningRange.rangeNew} note={`${percent(returningRange.rangeNew, returningRange.rangeNew + returningRange.rangeReturning)} are new`} />
        </div>
        <RetentionChart points={returningRange.points} unit={rangeInfo.hourly && !audienceLoad ? "hour" : "day"} />
        <h3 style={{ margin: "26px 0 4px", fontSize: 16 }}>Last 90 days, all visitors</h3>
        <p className={styles.rowMeta}>How many of the {retention.total.toLocaleString()} visitors in the last 90 days came back. This part ignores the date range above.</p>
        <div className={styles.analyticsDetailGrid}>
          <Metric label="Came back at least once" value={retention.returning} note={`${percent(retention.returning, retention.total)} of visitors - your returning visitor rate`} />
          <Metric label="Back after 1+ day" value={retention.day1} note={`${percent(retention.day1, retention.total)} of visitors`} />
          <Metric label="Back after 7+ days" value={retention.day7} note={`${percent(retention.day7, retention.total)} of visitors`} />
          <Metric label="Back after 30+ days" value={retention.day30} note={`${percent(retention.day30, retention.total)} of visitors`} />
        </div>        {retention.cohorts.length ? <details style={{ marginTop: 12 }}><summary style={{ cursor: "pointer", fontSize: 13 }}>Return rate by first-visit day</summary><table className={styles.table} style={{ marginTop: 8 }}><thead><tr><th>First visit</th><th>Visitors</th><th>Came back</th><th>Return rate</th></tr></thead><tbody>{retention.cohorts.map(([date, row]) => <tr key={date}><td>{date}</td><td>{row.visitors}</td><td>{row.returned}</td><td>{percent(row.returned, row.visitors)}</td></tr>)}</tbody></table></details> : null}
      </div>

      <CampaignCoverage startMs={rangeInfo.startMs} endMs={rangeInfo.endMs} />
      <div className="u-cards-300">
        <CountTable title="Traffic sources" rows={topSources} first="Source / campaign" second="Page views" />
        <CountTable title="Devices" rows={devices} first="Device" second="Page views" />
      </div>
        </>
      ) : null}

      {tab === "discovery" ? (
        <>
      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Discovery and orders</h2></div>
        <div className={styles.analyticsDetailGrid}>
          <Metric label="Sessions" value={sessions} />
          <Metric label="Searched" value={searchSessions} note={percent(searchSessions, sessions)} />
          <Metric label="Product impressions" value={impressions} />
          {orderCounts && <Metric label="Sessions with impressions" value={orderCounts.seen} note="At least one product seen" />}
          <Metric label="Product clicks" value={productClicks} note={percent(productClicks, impressions)} />
          <Metric label="Product-view sessions" value={productViewSessions} note={percent(productViewSessions, sessions)} />
          {orderCounts ? <>
            <Metric label="Added to cart" value={orderCounts.added} note="Tracked sessions" />
            <Metric label="Started checkout" value={orderCounts.started} note="Tracked sessions" />
            <Metric label="Paid orders" value={orderCounts.orders} note="Excludes test orders" />
            <Metric label="Ordered after an impression" value={orderCounts.converted} note={orderCounts.seen ? percent(orderCounts.converted, orderCounts.seen) + " of sessions with impressions" : "No tracked impressions"} />
          </> : <p>Order metrics unavailable.</p>}
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Inventory opportunities</h2></div>
        <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Search</th><th>Searches</th><th>Zero results</th><th>Average results</th><th>Opportunity</th></tr></thead><tbody>{searchGaps.map((row) => <tr key={row.query}><td>{row.query}</td><td>{row.searches}</td><td>{row.zero}</td><td>{row.averageResults.toFixed(1)}</td><td>{row.zero ? "Missing inventory" : "Low selection"}</td></tr>)}</tbody></table></div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Merchandising alerts</h2></div>
        <div className="u-cards-320">
          <div><h3>Seen but rarely clicked</h3>{weakDiscovery.length ? <table className={styles.table}><thead><tr><th>Product</th><th>Impressions</th><th>CTR</th></tr></thead><tbody>{weakDiscovery.map((row) => <tr key={row.slug}><td>{row.title}</td><td>{row.impressions}</td><td>{percent(row.clicks, row.impressions)}</td></tr>)}</tbody></table> : <p className={styles.rowMeta}>No high-impression weak-click products yet.</p>}</div>
          <div><h3>Viewed but no outbound click</h3>{weakConversion.length ? <table className={styles.table}><thead><tr><th>Product</th><th>Views</th><th>Outbound</th></tr></thead><tbody>{weakConversion.map((row) => <tr key={row.slug}><td>{row.title}</td><td>{row.views}</td><td>{row.outbound}</td></tr>)}</tbody></table> : <p className={styles.rowMeta}>No conversion alerts yet.</p>}</div>
        </div>
      </div>

      <div className="u-cards-300">
        <CountTable title="Top searches" rows={topSearches} first="Query" second="Searches" />
        <CountTable title={`Zero-result searches (${zeroResultSearches})`} rows={zeroSearches} first="Missing demand" second="Searches" />
        <CountTable title="Filter demand" rows={filters} first="Filter" second="Uses" />
        <CountTable title="Sort usage" rows={sorts} first="Sort" second="Uses" />
        <CountTable title="Most-browsed categories" rows={topCategories} first="Category" second="Views" />
        <CountTable title="Component performance" rows={topComponents} first="Component" second="Interactions" />
      </div>
        </>
      ) : null}

      {tab === "commerce" ? (
        <>
      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <div><h2>Cart and checkout</h2><p className={styles.rowMeta}>From adding to the cart to paying. Started checkout means someone opened Street&apos;s checkout page.</p></div>
        </div>
        {checkoutPhaseSplit ? <>
          <p className={styles.rowMeta}>This range crossed the checkout fix at {rolloutTimeLabel}. The before window may include sessions where checkout fields were blank; use the after window as the reliable checkout-rate baseline.</p>
          <div className="u-scroll-x u-mt-12">
            <table className={styles.table}>
              <thead><tr><th>Phase</th><th>Window</th><th>Sessions</th><th>Added to cart</th><th>Add-to-cart rate</th><th>Street checkouts</th><th>Cart → checkout</th><th>Paid orders</th><th>Checkout → paid</th><th>Brand hand-offs</th></tr></thead>
              <tbody>{checkoutPhaseSplit.map((phase) => {
                const checkoutSessions = phase.checkoutStarts?.sessions ?? 0;
                const paidRate = phase.paidOrders === null ? "—" : rate(phase.paidOrders, checkoutSessions);
                return <tr key={phase.key}>
                  <th scope="row">{phaseLabel(phase.key)}</th>
                  <td>{phaseWindowLabel(phase)}</td>
                  <td>{phase.stats.sessions.toLocaleString()}</td>
                  <td>{phase.addToCartSessions.toLocaleString()} sessions · {phase.stats.bagAdds.toLocaleString()} events</td>
                  <td>{rate(phase.addToCartSessions, phase.stats.sessions)}</td>
                  <td>{phase.checkoutStarts ? checkoutSessions.toLocaleString() : "—"}</td>
                  <td>{phase.checkoutStarts ? rate(checkoutSessions, phase.addToCartSessions) : "—"}</td>
                  <td>{phase.paidOrders === null ? "—" : phase.paidOrders.toLocaleString()}</td>
                  <td>{paidRate}</td>
                  <td>{phase.stats.handoffs.total.toLocaleString()}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </> : null}
        <div className={styles.analyticsDetailGrid}>
          <Metric label="Added to cart" value={commerce ? commerce.bagAdds : addToCartEvents.length} note={`${addToCartSessions.toLocaleString()} sessions`} />
          <Metric label="Blocked (needs a size)" value={commerce ? commerce.blocked : addToCartBlockedEvents.length} />
          <Metric label="Started checkout" value={checkoutStarts ? checkoutStarts.events : 0} note={checkoutStarts ? `${checkoutStarts.sessions.toLocaleString()} sessions` : "Unknown"} featured />
          <Metric label="Paid orders" value={liveSales ? liveSales.orders : 0} />
          <Metric label="Cart to checkout rate" value={percent(checkoutStarts?.sessions ?? 0, addToCartSessions)} note="Checkout sessions per cart session (approximate)" />
          <Metric label="Checkout to paid rate" value={percent(liveSales?.orders ?? 0, checkoutStarts?.sessions ?? 0)} note="Paid orders per checkout session" />
        </div>
        <div className="u-cards-300 u-mt-18">
          <CountTable title="Added to cart by brand" rows={addToCartByBrand} first="Brand" second="Adds" />
        </div>
        <p className={styles.rowMeta}>From before Street sold products itself: {(commerce ? commerce.checkoutClicks : checkoutClickEvents.length).toLocaleString()} clicks to a brand&apos;s own checkout in this range.</p>
      </section>
        </>
      ) : null}

      {tab === "catalog" ? (
        <>
      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Product performance</h2></div>
        {products.length ? <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Product</th><th>Brand</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Views</th><th>Outbound</th><th>Intent value</th><th>View → outbound</th></tr></thead><tbody>{products.map((row) => <tr key={row.slug}><td>{row.title}</td><td>{row.brand}</td><td>{row.impressions}</td><td>{row.clicks}</td><td>{percent(row.clicks, row.impressions)}</td><td>{row.views}</td><td>{row.outbound}</td><td>{money.format(row.intentValue)}</td><td>{percent(row.outbound, row.views)}</td></tr>)}</tbody></table></div> : <p className={styles.rowMeta}>Product scorecards begin filling after qualified traffic arrives.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Brand performance</h2></div>
        {brands.length ? <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Brand</th><th>Impressions</th><th>Product clicks</th><th>CTR</th><th>Views</th><th>Outbound</th><th>Intent value</th><th>View → outbound</th><th>Unique sessions</th></tr></thead><tbody>{brands.map((row) => <tr key={row.brand}><td>{row.brand}</td><td>{row.impressions}</td><td>{row.clicks}</td><td>{percent(row.clicks, row.impressions)}</td><td>{row.views}</td><td>{row.outbound}</td><td>{money.format(row.intentValue)}</td><td>{percent(row.outbound, row.views)}</td><td>{row.uniqueSessions}</td></tr>)}</tbody></table></div> : <p className={styles.rowMeta}>No qualified brand performance data yet.</p>}
      </div>
        </>
      ) : null}

      {tab === "health" ? (
        <>
      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Technical health</h2></div>
        <div className={styles.analyticsDetailGrid}>
          <Metric label="JS/resource errors" value={technicalCount.toLocaleString()} />
          <Metric label="Average page load" value={averageLoad ? `${averageLoad} ms` : "—"} />
          <Metric label="Slow page loads" value={slowPages.toLocaleString()} note="3 seconds or more" />
          <Metric label="Performance samples" value={performanceCount.toLocaleString()} />
        </div>
        {technicalCount ? <table className={`${styles.table} u-mt-16`}><thead><tr><th>Type</th><th>Page</th><th>Component</th><th>When</th></tr></thead><tbody>{technicalEvents.slice(0, 20).map((event, index) => <tr key={`${event.created_at}-${index}`}><td>{event.event_type}</td><td>{event.path}</td><td>{event.source_component}</td><td>{new Date(event.created_at).toLocaleString()}</td></tr>)}</tbody></table> : <p className={`${styles.rowMeta} u-mt-16`}>No browser or broken-image errors recorded for qualified traffic in this range.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Tracking health and audit</h2></div>
        <table className={styles.table}><tbody>
          <tr><td>Latest raw event</td><td>{(health ? health.latestEvent : rawEvents[0]?.created_at) ? new Date((health ? health.latestEvent : rawEvents[0]?.created_at) as string).toLocaleString() : "No events"}</td></tr>
          <tr><td>Raw events in range</td><td>{(health ? health.rawEvents : rawEvents.length).toLocaleString()}</td></tr>
          <tr><td>Qualified events in range</td><td>{(health ? health.qualifiedEvents : events.length).toLocaleString()}</td></tr>
          <tr><td>Recorded browser IDs</td><td>{audience.recordedVisitors.toLocaleString()}</td></tr>
          <tr><td>Likely-human visitors</td><td>{audience.likelyHumanVisitors.toLocaleString()}</td></tr>
          <tr><td>Suspected automated IDs</td><td>{audience.suspectedAutomatedVisitors.toLocaleString()}</td></tr>
          <tr><td>Unqualified short bounces</td><td>{audience.unqualifiedBounces.toLocaleString()}</td></tr>
          <tr><td>Events missing session ID</td><td>{(health ? health.missingSession : rawEvents.filter((event) => !event.session_id).length).toLocaleString()}</td></tr>
          <tr><td>Zero-result search rate</td><td>{percent(zeroResultSearches, searchCount)}</td></tr>
          <tr><td>Impression → product click rate</td><td>{percent(productClicks, impressions)}</td></tr>
          <tr><td>Product view → outbound rate</td><td>{percent(outboundRaw, productViews)}</td></tr>
        </tbody></table>
      </div>
        </>
      ) : null}
    </div>
  );
}
