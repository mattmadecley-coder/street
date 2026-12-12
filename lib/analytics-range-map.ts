import type { AnalyticsTrendPoint } from "@/lib/analytics-audience";
import { EMPTY_STATS, type WindowStats } from "@/lib/analytics-metrics";

export type RankedRow = { label: string; count: number };

export type RangeRollup = {
  stats: WindowStats;
  audience: { recordedVisitors: number; likelyHumanVisitors: number; engagedVisitors: number; socialVisitors: number; suspectedAutomatedVisitors: number; unqualifiedBounces: number };
  trend: AnalyticsTrendPoint[];
  topBrands: RankedRow[];
  topSearches: RankedRow[];
  zeroResultSearches: RankedRow[];
  estimatedValue: number;
  /** True when today's live rows hit the raw-row cap, so today may be undercounted. */
  todayTruncated: boolean;
};

export type RollupRange = { startMs: number; endMs: number; hourly: boolean; timeZone: string; startDateInput: string; endDateInput: string };


export type Summary = Record<string, number> & { trend: Array<{ day: string; visitors: number; recordedVisitors: number; sessions: number; outboundClicks: number; intentValue: number }>; top: Array<{ kind: string; key: string; n: number }> };

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Maps the SQL function's JSON onto the shapes the dashboard already uses. Exported for tests. */
export function mapSummary(summary: Summary, skeleton: AnalyticsTrendPoint[]): Omit<RangeRollup, "todayTruncated"> {
  const bounceBase = num(summary.bounceSessionsWithPageView);
  const brandVisits = num(summary.brandVisits);
  const productVisits = num(summary.productVisits);
  const checkoutClicks = num(summary.checkoutClicks);
  const stats: WindowStats = {
    ...EMPTY_STATS,
    visitors: num(summary.likelyHuman),
    recordedVisitors: num(summary.recorded),
    engagedVisitors: num(summary.engaged),
    sessions: num(summary.sessions),
    engagedSessions: num(summary.engagedSessions),
    bounceRate: bounceBase ? num(summary.bounceSessionsBounced) / bounceBase : null,
    pageViews: num(summary.pageViews),
    productViews: num(summary.productViews),
    productClicks: num(summary.productClicks),
    impressions: num(summary.impressions),
    searches: num(summary.searches),
    zeroResultSearches: num(summary.zeroResultSearches),
    bagAdds: num(summary.bagAdds),
    handoffs: {
      brandVisits,
      productVisits,
      checkoutClicks,
      total: brandVisits + productVisits + checkoutClicks,
      highIntent: productVisits + checkoutClicks,
      rawTotal: num(summary.rawHandoffs),
    },
    shoppers: num(summary.shoppers),
    intentValue: num(summary.intentValue),
  };
  const byDay = new Map(summary.trend.map((point) => [point.day, point]));
  const trend = skeleton.map((point) => {
    const row = byDay.get(point.key);
    return row ? { ...point, visitors: num(row.visitors), recordedVisitors: num(row.recordedVisitors), sessions: num(row.sessions), outboundClicks: num(row.outboundClicks), intentValue: num(row.intentValue) } : point;
  });
  const top = (kind: string): RankedRow[] => summary.top.filter((row) => row.kind === kind).slice(0, 6).map((row) => ({ label: row.key, count: num(row.n) }));
  return {
    stats,
    audience: {
      recordedVisitors: stats.recordedVisitors,
      likelyHumanVisitors: stats.visitors,
      engagedVisitors: stats.engagedVisitors,
      socialVisitors: num(summary.social),
      suspectedAutomatedVisitors: num(summary.suspected),
      unqualifiedBounces: num(summary.unqualifiedBounces),
    },
    trend,
    topBrands: top("brand_click"),
    topSearches: top("search"),
    zeroResultSearches: top("zero_search"),
    estimatedValue: num(summary.estimatedValue),
  };
}
export type AudienceSummary = {
  total: number; returning: number; day1: number; day7: number; day30: number;
  cohorts: Array<{ day: string; visitors: number; returned: number }>;
  rangeNew: number; rangeReturning: number;
  points: Array<{ day: string; new: number; total: number }>;
};
export type AudienceMix = {
  sources: Array<{ s: string | null; c: string | null; h: string | null; n: number }>;
  devices: Array<{ d: string | null; n: number }>;
};
export type ReturningSkeletonPoint = { key: string; label: string; newVisitors: number; returningVisitors: number };
export type AudienceRollup = {
  returning: { rangeNew: number; rangeReturning: number; points: ReturningSkeletonPoint[] };
  retention: { total: number; returning: number; day1: number; day7: number; day30: number; cohorts: Array<[string, { visitors: number; returned: number }]> };
  sources: Array<[string, number]>;
  devices: Array<[string, number]>;
};

/** Same labels the Overview uses: "source · campaign", else the referrer host, else "Direct / unknown". */
export function sourceLabelFromParts(source: string | null, campaign: string | null, host: string | null): string {
  if (source) return campaign ? `${source} \u00b7 ${campaign}` : source;
  return host ? host : "Direct / unknown";
}

/** Maps analytics_audience_summary and analytics_audience_mix onto what the Audience tab renders. Exported for tests. */
export function mapAudience(summary: AudienceSummary, mix: AudienceMix, skeleton: ReturningSkeletonPoint[]): AudienceRollup {
  const byDay = new Map(summary.points.map((point) => [point.day, point]));
  const points = skeleton.map((point) => {
    const row = byDay.get(point.key);
    if (!row) return point;
    const total = num(row.total);
    const fresh = num(row.new);
    return { ...point, newVisitors: fresh, returningVisitors: Math.max(0, total - fresh) };
  });
  const sourceCounts = new Map<string, number>();
  for (const row of mix.sources) {
    const label = sourceLabelFromParts(row.s || null, row.c || null, row.h || null);
    sourceCounts.set(label, (sourceCounts.get(label) ?? 0) + num(row.n));
  }
  return {
    returning: { rangeNew: num(summary.rangeNew), rangeReturning: num(summary.rangeReturning), points },
    retention: {
      total: num(summary.total), returning: num(summary.returning), day1: num(summary.day1), day7: num(summary.day7), day30: num(summary.day30),
      cohorts: summary.cohorts.map((row): [string, { visitors: number; returned: number }] => [row.day, { visitors: num(row.visitors), returned: num(row.returned) }]),
    },
    sources: [...sourceCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12),
    devices: mix.devices.map((row): [string, number] => [row.d || "unknown", num(row.n)]).slice(0, 5),
  };
}

/** Distinct likely-human people who reached each Overview funnel step (analytics_overview_funnel). */
export type OverviewFunnel = { visitors: number; productViewers: number; bagAdders: number; buyNow: number; bagCheckout: number; brandVisit: number; otherOutbound: number; shoppers: number };

export function mapFunnel(raw: Record<string, unknown> | null | undefined): OverviewFunnel {
  const read = (key: string) => {
    const parsed = Number(raw?.[key]);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  return { visitors: read("visitors"), productViewers: read("productViewers"), bagAdders: read("bagAdders"), buyNow: read("buyNow"), bagCheckout: read("bagCheckout"), brandVisit: read("brandVisit"), otherOutbound: read("otherOutbound"), shoppers: read("shoppers") };
}

export type DiscoveryProduct = { slug: string; title: string; brand: string; impressions: number; clicks: number; views: number; outbound: number; intentValue: number };
export type DiscoverySearchGap = { query: string; searches: number; totalResults: number; zero: number; averageResults: number };
/** Discovery & search tab data from analytics_discovery_summary (likely-human visitors only). */
export type DiscoveryRollup = {
  searchSessions: number; productViewSessions: number; outboundSessions: number;
  topSearches: Array<[string, number]>; zeroSearches: Array<[string, number]>; topCategories: Array<[string, number]>;
  topComponents: Array<[string, number]>; sorts: Array<[string, number]>; filters: Array<[string, number]>;
  searchGaps: DiscoverySearchGap[]; products: DiscoveryProduct[];
};

export function mapDiscovery(raw: Record<string, unknown> | null | undefined): DiscoveryRollup {
  const n = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0; };
  const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
  const pairs = (value: unknown): Array<[string, number]> => list(value).filter((row): row is unknown[] => Array.isArray(row) && typeof row[0] === "string").map((row) => [row[0] as string, n(row[1])]);
  return {
    searchSessions: n(raw?.searchSessions), productViewSessions: n(raw?.productViewSessions), outboundSessions: n(raw?.outboundSessions),
    topSearches: pairs(raw?.topSearches), zeroSearches: pairs(raw?.zeroSearches), topCategories: pairs(raw?.topCategories),
    topComponents: pairs(raw?.topComponents), sorts: pairs(raw?.sorts), filters: pairs(raw?.filters),
    searchGaps: list(raw?.searchGaps).map((row) => row as Record<string, unknown>).filter((row) => typeof row.query === "string").map((row) => ({ query: row.query as string, searches: n(row.searches), totalResults: n(row.totalResults), zero: n(row.zero), averageResults: n(row.averageResults) })),
    products: list(raw?.products).map((row) => row as Record<string, unknown>).filter((row) => typeof row.slug === "string").map((row) => ({ slug: row.slug as string, title: typeof row.title === "string" ? row.title : (row.slug as string), brand: typeof row.brand === "string" ? row.brand : "Unknown", impressions: n(row.impressions), clicks: n(row.clicks), views: n(row.views), outbound: n(row.outbound), intentValue: n(row.intentValue) })),
  };
}

export type CommerceRollup = {
  bagAdds: number; bagAddSessions: number; blocked: number; checkoutClicks: number; checkoutSessions: number; checkoutShoppers: number;
  checkoutIntentValue: number; addByBrand: Array<[string, number]>; checkoutByBrand: Array<[string, number]>; outboundByBrand: Array<[string, number]>;
};

/** Bag & checkout tab figures from analytics_commerce_summary (pre-sale intent; real orders are in sales_summary). */
export function mapCommerce(raw: Record<string, unknown> | null | undefined): CommerceRollup {
  const n = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0; };
  const pairs = (value: unknown): Array<[string, number]> => (Array.isArray(value) ? (value as unknown[]) : []).filter((row): row is unknown[] => Array.isArray(row) && typeof row[0] === "string").map((row) => [row[0] as string, n(row[1])]);
  return {
    bagAdds: n(raw?.bagAdds), bagAddSessions: n(raw?.bagAddSessions), blocked: n(raw?.blocked), checkoutClicks: n(raw?.checkoutClicks),
    checkoutSessions: n(raw?.checkoutSessions), checkoutShoppers: n(raw?.checkoutShoppers), checkoutIntentValue: n(raw?.checkoutIntentValue),
    addByBrand: pairs(raw?.addByBrand), checkoutByBrand: pairs(raw?.checkoutByBrand), outboundByBrand: pairs(raw?.outboundByBrand),
  };
}
export type CatalogBrandRow = { brand: string; impressions: number; clicks: number; views: number; outbound: number; uniqueSessions: number; intentValue: number };
export type CatalogRollup = { products: DiscoveryProduct[]; brands: CatalogBrandRow[] };

/** Products & brands tab tables from analytics_catalog_summary (top 30 each; pre-sale intent, real orders are in sales_summary). */
export function mapCatalog(raw: Record<string, unknown> | null | undefined): CatalogRollup {
  const n = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0; };
  const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
  const brands = list(raw?.brands).map((row) => row as Record<string, unknown>).filter((row) => typeof row.brand === "string").map((row) => ({
    brand: row.brand as string, impressions: n(row.impressions), clicks: n(row.clicks), views: n(row.views), outbound: n(row.outbound),
    uniqueSessions: n(row.uniqueSessions), intentValue: n(row.intentValue),
  }));
  return { products: mapDiscovery({ products: raw?.products }).products, brands };
}

export type HealthRow = { event_type: string; path: string | null; source_component: string | null; created_at: string };
export type HealthRollup = { techCount: number; techRecent: HealthRow[]; perfCount: number; avgLoadMs: number; slowCount: number; rawEvents: number; qualifiedEvents: number; missingSession: number; latestEvent: string | null };

/** Tracking health panels from analytics_health_summary: error counts, page-load timing and the tracking-audit counts. */
export function mapHealth(raw: Record<string, unknown> | null | undefined): HealthRollup {
  const n = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0; };
  const recent = (Array.isArray(raw?.techRecent) ? (raw?.techRecent as unknown[]) : []).map((row) => row as Record<string, unknown>).filter((row) => typeof row.event_type === "string" && typeof row.created_at === "string").map((row) => ({
    event_type: row.event_type as string,
    path: typeof row.path === "string" ? row.path : null,
    source_component: typeof row.source_component === "string" ? row.source_component : null,
    created_at: row.created_at as string,
  }));
  return {
    techCount: n(raw?.techCount), techRecent: recent, perfCount: n(raw?.perfCount), avgLoadMs: n(raw?.avgLoadMs), slowCount: n(raw?.slowCount),
    rawEvents: n(raw?.rawEvents), qualifiedEvents: n(raw?.qualifiedEvents), missingSession: n(raw?.missingSession),
    latestEvent: typeof raw?.latestEvent === "string" ? raw.latestEvent : null,
  };
}
