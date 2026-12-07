/**
 * Shipping quotes for a brand's cart, taken from the brand store's own public cart shipping-rates
 * lookup (the same one its cart page uses). Server-side only. Results are cached per brand + ZIP area
 * + cart shape so a busy product page never turns into traffic against a brand's store, and calls to
 * one brand are spaced out. When a brand's lookup is unavailable the caller supplies a flat fallback
 * rate; with neither, the result is "unavailable" and checkout for that brand must be blocked rather
 * than guessing a price.
 */
export type QuoteItem = { variantId: string; quantity: number };
export type QuoteAddress = { country: string; province?: string; zip: string };

export type ShippingOption = {
  code: string;
  name: string;
  priceCents: number;
  /** Business days the brand reports for transit, when it reports them. */
  transitDaysMin: number | null;
  transitDaysMax: number | null;
};

export type ShippingQuote =
  | { status: "ok"; source: "brand_rates" | "fallback"; options: ShippingOption[]; cachedAt: number }
  | { status: "unavailable"; reason: string };

export type FlatRate = { name: string; priceCents: number; transitDaysMin?: number; transitDaysMax?: number };

type FetchLike = typeof fetch;

const USER_AGENT = "StreetShippingQuote/1.0 (+https://streetdotcom.com)";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 10 * 60 * 1000;
const MIN_GAP_MS = 1000;
const REQUEST_TIMEOUT_MS = 12_000;

const cache = new Map<string, { at: number; value: ShippingQuote }>();
const lastCallByHost = new Map<string, number>();

/** Test helper. */
export function clearShippingQuoteCache() {
  cache.clear();
  lastCallByHost.clear();
}

type RawRate = { name?: unknown; presentment_name?: unknown; code?: unknown; price?: unknown; delivery_days?: unknown };

/** Pure: turns the brand's `shipping_rates` JSON into options, cheapest first. Skips rows without a usable price. */
export function parseShippingRates(json: unknown): ShippingOption[] {
  const rates = (json as { shipping_rates?: unknown } | null)?.shipping_rates;
  if (!Array.isArray(rates)) return [];
  const options: ShippingOption[] = [];
  for (const raw of rates as RawRate[]) {
    const price = Number(raw?.price);
    if (!Number.isFinite(price) || price < 0) continue;
    const days = Array.isArray(raw.delivery_days) ? raw.delivery_days.map(Number).filter((n) => Number.isFinite(n) && n >= 0) : [];
    const name = String(raw.presentment_name ?? raw.name ?? "Shipping").slice(0, 80);
    options.push({
      code: String(raw.code ?? name).slice(0, 80),
      name,
      priceCents: Math.round(price * 100),
      transitDaysMin: days.length ? Math.min(...days) : null,
      transitDaysMax: days.length ? Math.max(...days) : null,
    });
  }
  return options.sort((a, b) => a.priceCents - b.priceCents);
}

export function quoteCacheKey(host: string, items: QuoteItem[], address: QuoteAddress): string {
  const cart = [...items].sort((a, b) => a.variantId.localeCompare(b.variantId)).map((item) => `${item.variantId}x${item.quantity}`).join(",");
  const zipArea = address.country.toUpperCase() === "US" || address.country === "United States" ? address.zip.replace(/\s+/g, "").slice(0, 3) : address.zip.replace(/\s+/g, "").toUpperCase();
  return [host, address.country.toUpperCase(), (address.province ?? "").toUpperCase(), zipArea, cart].join("|");
}

function cookieHeader(response: Response): string {
  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  return cookies.map((cookie) => cookie.split(";")[0]).filter(Boolean).join("; ");
}

async function spaceOut(host: string, nowMs: () => number, sleep: (ms: number) => Promise<void>) {
  const wait = (lastCallByHost.get(host) ?? 0) + MIN_GAP_MS - nowMs();
  lastCallByHost.set(host, nowMs() + Math.max(wait, 0));
  if (wait > 0) await sleep(wait);
}

export type GetQuoteOptions = {
  storeUrl: string;
  items: QuoteItem[];
  address: QuoteAddress;
  fallback?: FlatRate | null;
  fetchImpl?: FetchLike;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export async function getShippingQuote(options: GetQuoteOptions): Promise<ShippingQuote> {
  const { storeUrl, items, address, fallback } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let origin: URL;
  try {
    origin = new URL(storeUrl);
    if (origin.protocol !== "https:") throw new Error("not https");
  } catch {
    return { status: "unavailable", reason: "invalid store url" };
  }
  if (!items.length || items.some((item) => !/^\d+$/.test(item.variantId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)) {
    return { status: "unavailable", reason: "invalid items" };
  }
  if (!address.zip.trim() || !address.country.trim()) return { status: "unavailable", reason: "address incomplete" };

  const key = quoteCacheKey(origin.host, items, address);
  const hit = cache.get(key);
  if (hit && nowMs() - hit.at < (hit.value.status === "ok" ? CACHE_TTL_MS : NEGATIVE_TTL_MS)) return hit.value;

  const useFallback = (reason: string): ShippingQuote => fallback
    ? { status: "ok", source: "fallback", cachedAt: nowMs(), options: [{ code: "flat", name: fallback.name, priceCents: fallback.priceCents, transitDaysMin: fallback.transitDaysMin ?? null, transitDaysMax: fallback.transitDaysMax ?? null }] }
    : { status: "unavailable", reason };

  let result: ShippingQuote;
  try {
    await spaceOut(origin.host, nowMs, sleep);
    const headers = { "User-Agent": USER_AGENT, Accept: "application/json" };
    const add = await fetchImpl(`${origin.origin}/cart/add.js`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ items: items.map((item) => ({ id: Number(item.variantId), quantity: item.quantity })) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!add.ok) {
      result = useFallback(`brand cart rejected the items (${add.status})`);
    } else {
      const params = new URLSearchParams({ "shipping_address[zip]": address.zip, "shipping_address[country]": address.country });
      if (address.province) params.set("shipping_address[province]", address.province);
      const rates = await fetchImpl(`${origin.origin}/cart/shipping_rates.json?${params.toString()}`, {
        headers: { ...headers, Cookie: cookieHeader(add) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const options = rates.ok ? parseShippingRates(await rates.json().catch(() => null)) : [];
      result = options.length ? { status: "ok", source: "brand_rates", options, cachedAt: nowMs() } : useFallback(rates.ok ? "brand returned no shipping options" : `brand rates lookup failed (${rates.status})`);
    }
  } catch (error) {
    result = useFallback(error instanceof Error ? `brand rates lookup error: ${error.message}` : "brand rates lookup error");
  }
  cache.set(key, { at: nowMs(), value: result });
  return result;
}
