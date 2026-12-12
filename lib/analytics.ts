import { LIGHT_EVENT_TYPES } from "@/lib/analytics-event-types";
import { BASE_EVENT_SELECT, DETAIL_FIRST_TABS, detailReadSince, mergeTabRows, TAB_DETAIL_TYPES, type AnalyticsTabKey } from "@/lib/analytics-tab-rows";
import { ANALYTICS_CACHE_TAG, ANALYTICS_REVALIDATE_SECONDS, hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";
import { supabaseRestKeyset } from "@/lib/supabase-keyset";
import { cache } from "react";

export type SiteEventType = string;

export type SiteEventInput = {
  eventType: SiteEventType;
  eventId?: string;
  anonymousUserId?: string;
  sessionId?: string;
  eventSequence?: number;
  query?: string;
  resultsCount?: number;
  productId?: string;
  brandSlug?: string;
  streetGroup?: string;
  streetCategory?: string;
  price?: number;
  path?: string;
  referrer?: string | null;
  sourceComponent?: string;
  position?: number;
  deviceType?: string;
  browser?: string;
  operatingSystem?: string;
  screenWidth?: number;
  language?: string;
  timezone?: string;
  landingPath?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  metadata?: Record<string, unknown>;
};

export async function logSiteEvent(input: SiteEventInput) {
  if (!hasSupabaseCatalog() || !input.anonymousUserId?.trim() || !input.sessionId?.trim()) return;
  try {
    await supabaseRest("site_events", {
      method: "POST",
      body: {
        event_type: input.eventType,
        event_id: input.eventId ?? undefined,
        anonymous_user_id: input.anonymousUserId,
        session_id: input.sessionId,
        event_sequence: input.eventSequence ?? null,
        query: input.query ?? null,
        results_count: input.resultsCount ?? null,
        product_id: input.productId ?? null,
        brand_slug: input.brandSlug ?? null,
        street_group: input.streetGroup ?? null,
        street_category: input.streetCategory ?? null,
        price: input.price ?? null,
        path: input.path ?? null,
        referrer: input.referrer ?? null,
        source_component: input.sourceComponent ?? null,
        position: input.position ?? null,
        device_type: input.deviceType ?? null,
        browser: input.browser ?? null,
        operating_system: input.operatingSystem ?? null,
        screen_width: input.screenWidth ?? null,
        language: input.language ?? null,
        timezone: input.timezone ?? null,
        landing_path: input.landingPath ?? null,
        utm_source: input.utmSource ?? null,
        utm_medium: input.utmMedium ?? null,
        utm_campaign: input.utmCampaign ?? null,
        utm_content: input.utmContent ?? null,
        utm_term: input.utmTerm ?? null,
        metadata: input.metadata ?? {},
      },
      prefer: "return=minimal",
    });
  } catch (error) {
    console.error("Street site event logging failed", error);
  }
}

export type SiteEventRow = {
  event_type: SiteEventType;
  anonymous_user_id: string | null;
  session_id: string | null;
  query: string | null;
  results_count: number | null;
  product_id: string | null;
  brand_slug: string | null;
  street_group: string | null;
  street_category: string | null;
  price: number | string | null;
  path: string | null;
  referrer: string | null;
  source_component: string | null;
  position: number | null;
  device_type: string | null;
  browser: string | null;
  operating_system: string | null;
  screen_width: number | null;
  language: string | null;
  timezone: string | null;
  landing_path: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type OutboundClickRow = {
  product_id: string | null;
  brand_slug: string;
  product_slug: string | null;
  product_title: string | null;
  product_price: number | string | null;
  destination_url: string;
  anonymous_user_id: string | null;
  session_id: string | null;
  source_component: string | null;
  source_path: string | null;
  search_query: string | null;
  position: number | null;
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  created_at: string;
};

/**
 * Hard ceiling on raw rows pulled into memory per query. Newest rows win, so
 * hitting it silently drops the OLDEST events in a long range. Callers that
 * show totals should check `ANALYTICS_ROW_CAP` against the row count and warn
 * (see getAnalyticsRows). A SQL-aggregate rebuild removes this limit.
 */
export const ANALYTICS_ROW_CAP = 50000;
const MAX_RAW_ANALYTICS_ROWS = ANALYTICS_ROW_CAP;

/**
 * `since` cutoffs computed from `Date.now()` to the millisecond mean every
 * request builds a unique Supabase REST URL, so Next's fetch cache (see
 * supabaseRest's `next.revalidate`) never gets a hit even though these are
 * idempotent reads on GET requests -- every page load is a fully live pull.
 * Rounding down to a shared window lets repeated loads within that window
 * (a person clicking between analytics pages, a second admin tab, a stray
 * refresh) reuse the same cached response instead of re-scanning the table.
 * A 5-minute window is a small enough lag for a single-operator dashboard.
 */
export function cacheFriendlySince(days: number, windowMs = 5 * 60 * 1000): string {
  const raw = Date.now() - days * 86400000;
  const rounded = Math.floor(raw / windowMs) * windowMs;
  return new Date(rounded).toISOString();
}

function safeAnalyticsLimit(limit: number) {
  if (!Number.isFinite(limit)) return MAX_RAW_ANALYTICS_ROWS;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_RAW_ANALYTICS_ROWS);
}

// Home and Compare only need fields used by audience qualification, headline
// metrics, trend points, and the small top-brand/search lists. Keeping this
// projection separate avoids moving large metadata/path payloads on every
// date-range click while the detailed Analytics tabs retain the full rows.
const LIGHT_EVENT_SELECT = "event_type,anonymous_user_id,session_id,query,results_count,product_id,brand_slug,price,path,referrer,source_component,device_type,browser,operating_system,screen_width,landing_path,utm_source,metadata,created_at";
const FULL_EVENT_SELECT = "event_type,anonymous_user_id,session_id,query,results_count,product_id,brand_slug,street_group,street_category,price,path,referrer,source_component,position,device_type,browser,operating_system,screen_width,language,timezone,landing_path,utm_source,utm_medium,utm_campaign,metadata,created_at";
// source_component is required: the Overview funnel splits Buy now / bag checkout / brand-page clicks by it (without it every click lands in "Other / older links").
const LIGHT_CLICK_SELECT = "product_id,brand_slug,product_slug,product_title,product_price,destination_url,anonymous_user_id,session_id,referrer,utm_source,source_component,created_at";
// Home and Compare do not need technical telemetry, impressions, or the
// detailed metadata used by the drill-down tabs. Keeping this allow-list in
// the query materially reduces the number of rows that have to cross the
// REST boundary while preserving the audience, headline, trend, and intent
// calculations those screens display.

const LIGHT_EVENT_TYPE_FILTER = `&event_type=in.(${LIGHT_EVENT_TYPES.join(",")})`;

async function recentRows<T>(table: string, select: string, limit: number, since?: string, brandSlug?: string, extraFilter = "", restOptions: { noStore?: boolean; tags?: string[]; revalidateSeconds?: number } = {}, until?: string): Promise<T[]> {
  const safeLimit = safeAnalyticsLimit(limit);
  const dateFilter = since ? `&created_at=gte.${encodeURIComponent(since)}` : "";
  const untilFilter = until ? `&created_at=lt.${encodeURIComponent(until)}` : "";
  const brandFilter = brandSlug ? `&brand_slug=eq.${encodeURIComponent(brandSlug)}` : "";
  return await supabaseRestKeyset<T>(`${table}?select=${select}${dateFilter}${untilFilter}${brandFilter}${extraFilter}&excluded=is.false`, 1000, safeLimit, restOptions);
}

/** Rows plus whether the read failed, so callers can tell "no data" from "could not load" (audit D2). */
export type ReadResult<T> = { rows: T[]; failed: boolean };

export const readSiteEvents = cache(async (limit = 5000, since?: string, brandSlug?: string): Promise<ReadResult<SiteEventRow>> => {
  if (!hasSupabaseCatalog()) return { rows: [], failed: false };
  try {
    const safeLimit = safeAnalyticsLimit(limit);
    const dateFilter = since ? `&created_at=gte.${encodeURIComponent(since)}` : "";
    // Filtering by brand here (rather than pulling every brand's events and
    // filtering in memory) matters for more than just speed: the row cap
    // above is shared across every brand, so an unfiltered pull can crowd a
    // smaller brand's events out of the window entirely and undercount it.
    const brandFilter = brandSlug ? `&brand_slug=eq.${encodeURIComponent(brandSlug)}` : "";
    // Cap via supabaseRestAll's own maxItems (a client-side stop once
    // enough rows are in hand), not an embedded PostgREST `limit=` query
    // param. Combining a `limit` query param with supabaseRestAll's
    // Range-header pagination broke silently once the real row count
    // (any day with meaningful traffic routinely passed 5000) exceeded
    // that limit: the loop kept requesting further Range-header pages
    // past what `limit` allowed, and PostgREST rejected the resulting
    // request with "Requested range not satisfiable -- Limit should be
    // greater than or equal to zero". That error was caught here and
    // swallowed into an empty array, so the whole admin analytics
    // dashboard quietly showed zeros any time a window's true event count
    // passed the limit -- which was most of the time, since the site sees
    // well over 5000 events in a normal 30-day window.
    //
    // Tagged under ANALYTICS_CACHE_TAG, not the default CATALOG_CACHE_TAG:
    // these reads used to inherit the catalog tag, so every brand sync
    // (cron catalog/classify/storefront-health, QStash per-brand sync, any
    // admin brand edit) called revalidateTag on it and wiped this cache too
    // -- which happens far more often than the 5-minute cacheFriendlySince
    // window these reads are built around, so in practice almost every
    // dashboard load was a full live 90-day pull instead of a cache hit.
    const rows = await supabaseRestKeyset<SiteEventRow>(`site_events?select=event_type,anonymous_user_id,session_id,query,results_count,product_id,brand_slug,street_group,street_category,price,path,referrer,source_component,position,device_type,browser,operating_system,screen_width,language,timezone,landing_path,utm_source,utm_medium,utm_campaign,metadata,created_at${dateFilter}${brandFilter}&excluded=is.false`, 1000, safeLimit, { tags: [ANALYTICS_CACHE_TAG], revalidateSeconds: ANALYTICS_REVALIDATE_SECONDS });
    return { rows, failed: false };
  } catch (error) {
    console.error("Street analytics read failed", error);
    return { rows: [], failed: true };
  }
});

export const getRecentSiteEvents = cache(async (limit = 5000, since?: string, brandSlug?: string): Promise<SiteEventRow[]> => (await readSiteEvents(limit, since, brandSlug)).rows);

export const readOutboundClicks = cache(async (limit = 5000, since?: string, brandSlug?: string): Promise<ReadResult<OutboundClickRow>> => {
  if (!hasSupabaseCatalog()) return { rows: [], failed: false };
  try {
    const safeLimit = safeAnalyticsLimit(limit);
    const dateFilter = since ? `&created_at=gte.${encodeURIComponent(since)}` : "";
    const brandFilter = brandSlug ? `&brand_slug=eq.${encodeURIComponent(brandSlug)}` : "";
    // See getRecentSiteEvents above for why maxItems (not an embedded
    // `limit=` query param) is the right way to cap this, and for why this
    // is tagged under ANALYTICS_CACHE_TAG instead of the default catalog tag.
    const rows = await supabaseRestKeyset<OutboundClickRow>(`outbound_clicks?select=product_id,brand_slug,product_slug,product_title,product_price,destination_url,anonymous_user_id,session_id,source_component,source_path,search_query,position,referrer,utm_source,utm_medium,utm_campaign,created_at${dateFilter}${brandFilter}&excluded=is.false`, 1000, safeLimit, { tags: [ANALYTICS_CACHE_TAG], revalidateSeconds: ANALYTICS_REVALIDATE_SECONDS });
    return { rows, failed: false };
  } catch (error) {
    console.error("Street outbound click read failed", error);
    return { rows: [], failed: true };
  }
});

export const getRecentOutboundClicks = cache(async (limit = 5000, since?: string, brandSlug?: string): Promise<OutboundClickRow[]> => (await readOutboundClicks(limit, since, brandSlug)).rows);

export const getRecentOutboundClicksLight = cache(async (limit = ANALYTICS_ROW_CAP, since?: string): Promise<OutboundClickRow[]> => {
  if (!hasSupabaseCatalog()) return [];
  try {
    return await recentRows<OutboundClickRow>("outbound_clicks", LIGHT_CLICK_SELECT, limit, since, undefined, "", { tags: [ANALYTICS_CACHE_TAG], revalidateSeconds: ANALYTICS_REVALIDATE_SECONDS });
  } catch (error) {
    console.error("Street light outbound read failed", error);
    return [];
  }
});

/** Events and outbound clicks since a cutoff, plus whether the row cap clipped the oldest rows. */
export const getAnalyticsRows = cache(async (sinceIso: string): Promise<{ events: SiteEventRow[]; clicks: OutboundClickRow[]; truncated: boolean; failed?: boolean }> => {
  const startedAt = Date.now();
  const [eventResult, clickResult] = await Promise.all([
    readSiteEvents(ANALYTICS_ROW_CAP, sinceIso),
    readOutboundClicks(ANALYTICS_ROW_CAP, sinceIso),
  ]);
  const events = eventResult.rows;
  const clicks = clickResult.rows;
  const failed = eventResult.failed || clickResult.failed;
  const truncated = events.length >= ANALYTICS_ROW_CAP || clicks.length >= ANALYTICS_ROW_CAP;
  const durationMs = Date.now() - startedAt;
  if (durationMs >= 1000 || truncated) {
    console.info("Street analytics loader", {
      durationMs,
      sinceIso,
      eventRows: events.length,
      clickRows: clicks.length,
      truncated,
    });
  }
  return { events, clicks, truncated, failed };
});

export const getAnalyticsRowsLight = cache(async (sinceIso: string, untilIso?: string): Promise<{ events: SiteEventRow[]; clicks: OutboundClickRow[]; truncated: boolean }> => {
  if (untilIso) {
    // A bounded window in the past (the partial last day of a comparison period): read it live, once. It is
    // at most one day of rows, and an arbitrary end time would only fill the data cache with unusable entries.
    const live = { noStore: true };
    const [events, clicks] = await Promise.all([
      recentRows<SiteEventRow>("site_events", LIGHT_EVENT_SELECT, ANALYTICS_ROW_CAP, sinceIso, undefined, LIGHT_EVENT_TYPE_FILTER, live, untilIso),
      recentRows<OutboundClickRow>("outbound_clicks", LIGHT_CLICK_SELECT, ANALYTICS_ROW_CAP, sinceIso, undefined, "", live, untilIso),
    ]);
    return { events, clicks, truncated: events.length >= ANALYTICS_ROW_CAP || clicks.length >= ANALYTICS_ROW_CAP };
  }
  // Keep history cacheable, but always read the most recent window live so a
  // new event appears in the dashboard without waiting for the history cache
  // to expire. The two ranges do not overlap, so the merge is deterministic.
  const liveSinceMs = Date.now() - 15 * 60 * 1000;
  const liveSince = new Date(liveSinceMs).toISOString();
  const cached = { tags: [ANALYTICS_CACHE_TAG], revalidateSeconds: ANALYTICS_REVALIDATE_SECONDS };
  const live = { noStore: true };
  const [historyEvents, liveEvents, historyClicks, liveClicks] = await Promise.all([
    recentRows<SiteEventRow>("site_events", LIGHT_EVENT_SELECT, ANALYTICS_ROW_CAP, sinceIso, undefined, LIGHT_EVENT_TYPE_FILTER, cached, liveSince),
    recentRows<SiteEventRow>("site_events", LIGHT_EVENT_SELECT, ANALYTICS_ROW_CAP, liveSince, undefined, LIGHT_EVENT_TYPE_FILTER, live),
    recentRows<OutboundClickRow>("outbound_clicks", LIGHT_CLICK_SELECT, ANALYTICS_ROW_CAP, sinceIso, undefined, "", cached, liveSince),
    recentRows<OutboundClickRow>("outbound_clicks", LIGHT_CLICK_SELECT, ANALYTICS_ROW_CAP, liveSince, undefined, "", live),
  ]);
  const events = [...liveEvents, ...historyEvents].slice(0, ANALYTICS_ROW_CAP);
  const clicks = [...liveClicks, ...historyClicks].slice(0, ANALYTICS_ROW_CAP);
  return { events, clicks, truncated: events.length >= ANALYTICS_ROW_CAP || clicks.length >= ANALYTICS_ROW_CAP };
});

/**
 * Rows for one drill-down tab (audit C1). Reads the tab's detail event types
 * with every column and all other types with only the base columns, then
 * merges them (see lib/analytics-tab-rows.ts). Same events as getAnalyticsRows,
 * far fewer bytes, and the tab's own types are no longer crowded out by noise.
 */
export const getAnalyticsRowsForTab = cache(async (sinceIso: string, tab: Exclude<AnalyticsTabKey, "overview">): Promise<{ events: SiteEventRow[]; clicks: OutboundClickRow[]; truncated: boolean; failed?: boolean }> => {
  if (!hasSupabaseCatalog()) return { events: [], clicks: [], truncated: false };
  const startedAt = Date.now();
  const detailTypes = TAB_DETAIL_TYPES[tab];
  const cached = { tags: [ANALYTICS_CACHE_TAG], revalidateSeconds: ANALYTICS_REVALIDATE_SECONDS };
  const baseFilter = detailTypes.length ? `&event_type=not.in.(${detailTypes.join(",")})` : "";
  try {
    // One side is read first and, when it hits the cap, its oldest row is the coverage floor:
    // rows older than that are discarded by the merge anyway, so the second read starts there
    // instead of fetching up to another cap of rows. Health reads its (noisy) detail types first.
    const readBase = (since: string) => recentRows<SiteEventRow>("site_events", BASE_EVENT_SELECT, ANALYTICS_ROW_CAP, since, undefined, baseFilter, cached);
    const readDetail = (since: string) => detailTypes.length ? recentRows<SiteEventRow>("site_events", FULL_EVENT_SELECT, ANALYTICS_ROW_CAP, since, undefined, `&event_type=in.(${detailTypes.join(",")})`, cached) : Promise.resolve([] as SiteEventRow[]);
    const clicksPromise = readOutboundClicks(ANALYTICS_ROW_CAP, sinceIso);
    let base: SiteEventRow[];
    let detail: SiteEventRow[];
    if (DETAIL_FIRST_TABS.includes(tab)) {
      detail = await readDetail(sinceIso);
      base = await readBase(detailReadSince(detail, ANALYTICS_ROW_CAP, sinceIso));
    } else {
      base = await readBase(sinceIso);
      detail = await readDetail(detailReadSince(base, ANALYTICS_ROW_CAP, sinceIso));
    }
    const clickResult = await clicksPromise;
    const merged = mergeTabRows(base, detail, ANALYTICS_ROW_CAP);
    const truncated = merged.truncated || clickResult.rows.length >= ANALYTICS_ROW_CAP;
    const durationMs = Date.now() - startedAt;
    if (durationMs >= 1000 || truncated) console.info("Street analytics tab loader", { tab, durationMs, sinceIso, baseRows: base.length, detailRows: detail.length, clickRows: clickResult.rows.length, truncated });
    return { events: merged.events, clicks: clickResult.rows, truncated, failed: clickResult.failed };
  } catch (error) {
    console.error("Street analytics tab read failed", error);
    return { events: [], clicks: [], truncated: false, failed: true };
  }
});

let earliestCache: { at: number; value: number | null } | null = null;

/** Timestamp of the very first tracked event (cached 10 minutes), used to explain "No prior data". */
export async function getEarliestEventMs(): Promise<number | null> {
  if (earliestCache && Date.now() - earliestCache.at < 600_000) return earliestCache.value;
  if (!hasSupabaseCatalog()) return null;
  try {
    const rows = await supabaseRest<Array<{ created_at: string }>>("site_events?select=created_at&order=created_at.asc&limit=1", { noStore: true });
    const value = rows[0] ? new Date(rows[0].created_at).getTime() : null;
    earliestCache = { at: Date.now(), value: Number.isFinite(value as number) ? value : null };
    return earliestCache.value;
  } catch {
    return null;
  }
}

/** Like getAnalyticsRows, but filtered to one brand server-side so a busy brand cannot crowd a small one out of the row cap. */
export async function getAnalyticsRowsForBrand(brandSlug: string, sinceIso: string): Promise<{ events: SiteEventRow[]; clicks: OutboundClickRow[]; truncated: boolean }> {
  const [events, clicks] = await Promise.all([
    getRecentSiteEvents(ANALYTICS_ROW_CAP, sinceIso, brandSlug),
    getRecentOutboundClicks(ANALYTICS_ROW_CAP, sinceIso, brandSlug),
  ]);
  return { events, clicks, truncated: events.length >= ANALYTICS_ROW_CAP || clicks.length >= ANALYTICS_ROW_CAP };
}
