type SupabaseConfig = { url: string; serviceKey: string; restPath: string };

type RestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  prefer?: string;
  range?: { from: number; to: number };
  /** Bypass the shared catalog cache for reads that must see the latest write (e.g. sync bookkeeping). */
  noStore?: boolean;
  /** Override the normal one-hour catalog cache for time-sensitive reads. */
  revalidateSeconds?: number;
  /** Override the default cache tag (CATALOG_CACHE_TAG) — see ANALYTICS_CACHE_TAG for why. */
  tags?: string[];
};

/**
 * Tag applied to every cached catalog read. The daily cron sync calls
 * `revalidateTag(CATALOG_CACHE_TAG)` as soon as it finishes writing, so pages
 * refresh immediately after new data lands instead of waiting out the TTL below.
 */
export const CATALOG_CACHE_TAG = "street-catalog";
export const CATALOG_REVALIDATE_SECONDS = 3600;

/**
 * Separate tag for the admin analytics dashboard's site_events/outbound_clicks reads.
 * These used to be cached under CATALOG_CACHE_TAG by default (supabaseRest's fallback),
 * which meant every brand catalog sync (cron catalog/classify/storefront-health runs,
 * the per-brand QStash sync fan-out, any admin brand edit) called
 * revalidateTag(CATALOG_CACHE_TAG) and silently blew away the analytics cache too —
 * with brands syncing continually, that happens far more often than the 5-minute
 * cacheFriendlySinceMs window the analytics code relies on, so in practice almost
 * every analytics page load was a full live 90-day pull across two tables instead of
 * a cache hit. Analytics reads get their own tag so brand syncs don't touch them.
 */
export const ANALYTICS_CACHE_TAG = "street-analytics";
export const ANALYTICS_REVALIDATE_SECONDS = 300;

type ArrayItem<T> = T extends Array<infer Item> ? Item : T;

function getConfig(): SupabaseConfig | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !serviceKey) return null;

  // Production goes through Kong at /rest/v1. The lean staging PostgREST
  // container is mounted directly at the root, so its path is configurable.
  const url = rawUrl
    .trim()
    .replace(/\/$/, "");
  const restPath = (process.env.POSTGREST_BASE_PATH ?? "/rest/v1")
    .trim()
    .replace(/^\/+|\/+$/g, "");

  return { url, serviceKey, restPath };
}

export function hasSupabaseCatalog() {
  return Boolean(getConfig());
}

function headers(config: SupabaseConfig, options: RestOptions, count = false) {
  const preferences = [options.prefer ?? "return=representation", ...(count ? ["count=exact"] : [])].join(",");
  return {
    apikey: config.serviceKey,
    Authorization: `Bearer ${config.serviceKey}`,
    "Content-Type": "application/json",
    Prefer: preferences,
    ...(options.range ? { Range: `${options.range.from}-${options.range.to}`, "Range-Unit": "items" } : {}),
  };
}

function responseError(data: unknown, status: number) {
  if (typeof data === "object" && data && "message" in data) {
    const parts = [String((data as { message: unknown }).message)];
    if ("details" in data && (data as { details: unknown }).details) parts.push(String((data as { details: unknown }).details));
    return parts.join(" -- ");
  }
  return `Supabase request failed (${status})`;
}

export async function supabaseRest<T>(path: string, options: RestOptions = {}): Promise<T> {
  const config = getConfig();
  if (!config) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");

  const method = options.method ?? "GET";
  const revalidateSeconds = Number.isFinite(options.revalidateSeconds)
    ? Math.max(0, Number(options.revalidateSeconds))
    : CATALOG_REVALIDATE_SECONDS;
  // Only idempotent reads are safe to cache. Writes (and reads explicitly
  // marked noStore, e.g. read-before-upsert checks) always hit Supabase live.
  const cacheInit: Partial<RequestInit> = method === "GET" && !options.noStore
    ? { next: { revalidate: revalidateSeconds, tags: options.tags ?? [CATALOG_CACHE_TAG] } }
    : { cache: "no-store" };

  const response = await fetch(`${config.url}${config.restPath ? `/${config.restPath}` : ""}/${path}`, {
    method,
    headers: headers(config, options),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    ...cacheInit,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(responseError(data, response.status));
  return data as T;
}

export async function supabaseRestPage<T>(path: string, range: { from: number; to: number }, restOptions: { noStore?: boolean; revalidateSeconds?: number; tags?: string[]; /** Ask for the exact total (default). A count scans every matching row, so pages that do not need it pass false. */ count?: boolean; requireTotal?: boolean } = {}): Promise<{ data: T[]; total: number }> {
  const config = getConfig();
  if (!config) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");

  const options: RestOptions = { range };
  const revalidateSeconds = Number.isFinite(restOptions.revalidateSeconds)
    ? Math.max(0, Number(restOptions.revalidateSeconds))
    : CATALOG_REVALIDATE_SECONDS;
  const cacheInit: Partial<RequestInit> = restOptions.noStore
    ? { cache: "no-store" }
    : { next: { revalidate: revalidateSeconds, tags: restOptions.tags ?? [CATALOG_CACHE_TAG] } };

  const response = await fetch(`${config.url}${config.restPath ? `/${config.restPath}` : ""}/${path}`, {
    headers: headers(config, options, restOptions.count !== false),
    ...cacheInit,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(responseError(data, response.status));

  const totalText = response.headers.get("content-range")?.split("/")[1] ?? "";
  if (restOptions.requireTotal && (!/^\d+$/.test(totalText) || !Array.isArray(data))) throw new Error("Exact count unavailable");
  const total = Number(totalText);
  return { data: Array.isArray(data) ? data as T[] : [], total: Number.isFinite(total) ? total : 0 };
}

// How many pages we'll ever have in flight to Supabase at once. Bounds the
// burst so a huge maxItems (e.g. an analytics export) can't fire hundreds of
// concurrent requests, while still letting a normal catalog/search scan
// (~10 pages) fetch in one wave instead of one round trip at a time.
const MAX_CONCURRENT_PAGES = 8;

export async function supabaseRestAll<T>(path: string, pageSize = 500, maxItems?: number, restOptions: { noStore?: boolean; revalidateSeconds?: number; tags?: string[] } = {}): Promise<ArrayItem<T>[]> {
  // First page also asks for an exact count via supabaseRestPage's
  // count=exact header, so we learn the total row count up front and can
  // fire every remaining page in parallel instead of paging sequentially.
  // Sequential paging was the dominant cause of slow cold-cache search and
  // Shop All loads (~10 serial round trips for the full candidate scan).
  const first = await supabaseRestPage<ArrayItem<T>>(path, { from: 0, to: pageSize - 1 }, restOptions);
  let all: ArrayItem<T>[] = first.data;

  if (maxItems && all.length >= maxItems) return all.slice(0, maxItems);
  if (first.data.length < pageSize) return all;

  const total = first.total || all.length;
  const cap = maxItems ? Math.min(total, maxItems) : total;

  const remainingRanges: { from: number; to: number }[] = [];
  for (let from = pageSize; from < cap; from += pageSize) {
    remainingRanges.push({ from, to: Math.min(from + pageSize - 1, cap - 1) });
  }
  if (remainingRanges.length === 0) return all;

  const pages: ArrayItem<T>[][] = new Array(remainingRanges.length);
  for (let i = 0; i < remainingRanges.length; i += MAX_CONCURRENT_PAGES) {
    const batch = remainingRanges.slice(i, i + MAX_CONCURRENT_PAGES);
    // Only the first page needs the exact total (it sizes the loop above); counting again on every
    // later page repeated a full scan of the matching rows for nothing (audit B1).
    const batchResults = await Promise.all(batch.map((range) => supabaseRestPage<ArrayItem<T>>(path, range, { ...restOptions, count: false })));
    for (let j = 0; j < batchResults.length; j++) pages[i + j] = batchResults[j].data;
  }
  for (const page of pages) all = all.concat(page);

  return maxItems ? all.slice(0, maxItems) : all;
}
