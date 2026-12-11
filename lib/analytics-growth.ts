import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";

export type SearchDailyRow = {
  query: string;
  searches: number | string;
  zero_result_searches: number | string;
  total_results: number | string;
  search_clicks: number | string;
  outbound_clicks: number | string;
};

export type CampaignDailyRow = {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
  visitors: number | string;
  sessions: number | string;
  product_views: number | string;
  outbound_clicks: number | string;
  outbound_sessions: number | string;
};

export type PositionDailyRow = {
  source_component: string;
  position: number | string;
  impressions: number | string;
  product_clicks: number | string;
};

/**
 * Growth panels, aggregated in the database (supabase/migrations/20261211_growth_range_functions.sql).
 * `fromDay` is the first UTC day, `untilDay` the day after the last one (exclusive). One query per panel,
 * a few rows each, bounded by the created_at index: the old daily views were recomputed on every 500-row page.
 */
async function growthRpc<T>(name: string, fromDay: string, untilDay: string): Promise<T[]> {
  if (!hasSupabaseCatalog()) return [];
  return supabaseRest<T[]>(`rpc/${name}`, { method: "POST", body: { p_from: fromDay, p_until: untilDay }, revalidateSeconds: 300 });
}

export function getSearchDaily(fromDay: string, untilDay: string): Promise<SearchDailyRow[]> {
  return growthRpc<SearchDailyRow>("analytics_growth_searches", fromDay, untilDay);
}

export function getCampaignDaily(fromDay: string, untilDay: string): Promise<CampaignDailyRow[]> {
  return growthRpc<CampaignDailyRow>("analytics_growth_campaigns", fromDay, untilDay);
}

export function getPositionDaily(fromDay: string, untilDay: string): Promise<PositionDailyRow[]> {
  return growthRpc<PositionDailyRow>("analytics_growth_positions", fromDay, untilDay);
}
