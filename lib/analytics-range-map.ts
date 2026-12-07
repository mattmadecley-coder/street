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

