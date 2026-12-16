/**
 * Shipping quotes for a brand's cart, taken from the brand store's own public cart shipping-rates
 * lookup (the same one its cart page uses). Server-side only. Results are cached per brand + ZIP area
 * + cart shape so a busy product page never turns into traffic against a brand's store, and calls to
 * one brand are spaced out. When a brand's lookup is unavailable the caller supplies a flat fallback
 * rate; with neither, the result is "unavailable" and checkout for that brand must be blocked rather
 * than guessing a price.
 */
import { verifiedCosts, type UnitCosts } from "@/lib/market-cost";
import { convertMajorToUsd } from "@/lib/currency";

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
  | { status: "ok"; source: "brand_rates" | "fallback"; options: ShippingOption[]; cachedAt: number; costs?: UnitCosts }
  | { status: "unavailable"; reason: string };

export type FlatRate = { name: string; priceCents: number; transitDaysMin?: number; transitDaysMax?: number };

type FetchLike = typeof fetch;

const USER_AGENT = "StreetShippingQuote/1.0 (+https://streetdotcom.com)";
const CACHE_TTL_MS = 5 * 60 * 1000;

const MIN_GAP_MS = 1000;
const REQUEST_TIMEOUT_MS = 9_000;

const cache = new Map<string, { at: number; value: ShippingQuote }>();
const lastCallByHost = new Map<string, number>();

/** Test helper. */
export function clearShippingQuoteCache() {
  cache.clear();
  lastCallByHost.clear();
}

type RawRate = { name?: unknown; presentment_name?: unknown; code?: unknown; price?: unknown; delivery_days?: unknown };

/** Pure: turns the brand's `shipping_rates` JSON into options, cheapest first. Skips rows without a usable price. */
export function parseShippingRates(json: unknown, currency = "USD"): ShippingOption[] {
  const rates = (json as { shipping_rates?: unknown } | null)?.shipping_rates;
  if (!Array.isArray(rates)) return [];
  const options: ShippingOption[] = [];
  for (const raw of rates as RawRate[]) {
    if (!raw || !["string", "number"].includes(typeof raw.price) || !/^\d+(\.\d{1,2})?$/.test(String(raw.price))) continue;
    const price = Number(raw.price);
    const priceUsd = convertMajorToUsd(price, currency);
    if (priceUsd == null || !Number.isSafeInteger(Math.round(priceUsd * 100)) || price < 0) continue;
    const days = Array.isArray(raw.delivery_days) ? raw.delivery_days.map(Number).filter((n) => Number.isFinite(n) && n >= 0) : [];
    const name = String(raw.presentment_name ?? raw.name ?? "Shipping").slice(0, 80);
    options.push({
      code: String(raw.code ?? name).slice(0, 80),
      name,
      priceCents: Math.round(priceUsd * 100),
      transitDaysMin: days.length ? Math.min(...days) : null,
      transitDaysMax: days.length ? Math.max(...days) : null,
    });
  }
  return options.sort((a, b) => a.priceCents - b.priceCents);
}

export function quoteCacheKey(host: string, items: QuoteItem[], address: QuoteAddress): string {
  const cart = [...items].sort((a, b) => a.variantId.localeCompare(b.variantId)).map((item) => `${item.variantId}x${item.quantity}`).join(",");
  const zipArea = address.zip.replace(/\s+/g, "").toUpperCase();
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
  fresh?: boolean;
  fetchImpl?: FetchLike;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Verify the brand cart's item prices without requesting a shipping rate. */
  verifyCostsOnly?: boolean;
};

export async function getShippingQuote(options: GetQuoteOptions): Promise<ShippingQuote> {
  const { storeUrl, items, address, fallback } = options;
  const verifyCostsOnly = options.verifyCostsOnly === true;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let origin: URL;
  try {
    origin = new URL(storeUrl);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.port) throw new Error("not https");
  } catch {
    return { status: "unavailable", reason: "invalid store url" };
  }
  if (!items.length || items.some((item) => !/^\d+$/.test(item.variantId) || !Number.isSafeInteger(Number(item.variantId)) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)) {
    return { status: "unavailable", reason: "invalid items" };
  }
  if ((!verifyCostsOnly && !address.zip.trim()) || !address.country.trim()) return { status: "unavailable", reason: "address incomplete" };

  const key = quoteCacheKey(origin.host, items, verifyCostsOnly ? { ...address, zip: "*" } : address);
  const hit = cache.get(key);
  if (options.fresh) cache.delete(key);
  if (!options.fresh && hit && nowMs() - hit.at < CACHE_TTL_MS) return hit.value;

  let costs: UnitCosts | undefined;
  const fallbackResult = (reason: string): ShippingQuote => fallback
    ? { status: "ok", source: "fallback", costs, cachedAt: nowMs(), options: [{ code: "flat", name: fallback.name, priceCents: fallback.priceCents, transitDaysMin: fallback.transitDaysMin ?? null, transitDaysMax: fallback.transitDaysMax ?? null }] }
    : { status: "unavailable", reason };

  try {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    await spaceOut(origin.host, nowMs, sleep);
    const jar = new Map<string, string>();
    let base = origin.origin;
    async function request(path: string, body?: string, type = "application/json") {
      const headers: Record<string,string> = { "User-Agent": USER_AGENT, Accept: "application/json" };
      if (body) headers["Content-Type"] = type;
      if (jar.size) headers.Cookie = Array.from(jar, ([k,v]) => k + "=" + v).join("; ");
      const response = await fetchImpl(base + path, { method: body ? "POST" : "GET", body, headers, signal, redirect: "manual", cache: "no-store" });
      for (const cookie of cookieHeader(response).split("; ")) {
        const index = cookie.indexOf("=");
        if (index > 0) jar.set(cookie.slice(0, index), cookie.slice(index + 1));
      }
      return response;
    }
    // Choose the shopper's market instead of the data center's country.
    const market = address.country === "United States" ? "US" : address.country.toUpperCase();
    let locale = "";
    if (/^[A-Z]{2}$/.test(market)) {
      const form = new URLSearchParams({ form_type: "localization", _method: "put", country_code: market, return_to: "/cart" });
      const selected = await request("/localization", form.toString(), "application/x-www-form-urlencoded");
      if (!selected.ok && ![301,302,303,307,308].includes(selected.status)) {
        await selected.body?.cancel();
        return { status: "unavailable", reason: "market unavailable" };
      }
      const target = new URL(selected.headers.get("location") || "/", base);
      if (target.origin !== base) {
        await selected.body?.cancel();
        return { status: "unavailable", reason: "market redirect" };
      }
      if (target.origin === base && /^\/[a-zA-Z-]{2,9}\/cart$/.test(target.pathname)) locale = target.pathname.slice(0,-5);
      await selected.body?.cancel();
    }
    const add = await request(locale + "/cart/add.js", JSON.stringify({ items: items.map(item => ({ id: Number(item.variantId), quantity: item.quantity })) }));
    await add.body?.cancel();
    if (!add.ok || !jar.size) return fallbackResult("cart unavailable");
    let cart = await request(locale + "/cart.js");
    if (cart.status === 301) {
      const target = new URL(cart.headers.get("location") || "/", base);
      if (target.protocol === "https:" && !target.port && target.hostname.replace(/^www\./,"") === origin.hostname.replace(/^www\./,"") &&
          target.origin !== base && target.pathname === "/cart.js") {
        base = target.origin;
        locale = "";
        cart = await request("/cart.js");
      }
    }
    if (!cart.ok) return fallbackResult("cart not verified");
    const snapshot = await cart.json();
    costs = verifiedCosts(snapshot, items) ?? undefined;
    if (!costs) return { status: "unavailable", reason: "unverified item costs" };
    if (verifyCostsOnly) {
      const result: ShippingQuote = { status: "ok", source: "brand_rates", costs, cachedAt: nowMs(), options: [] };
      if (cache.size >= 2000) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: nowMs(), value: result });
      return result;
    }
    const params = new URLSearchParams({ "shipping_address[zip]": address.zip, "shipping_address[country]": address.country });
    if (address.province) params.set("shipping_address[province]", address.province);
    const rates = await request(locale + "/cart/shipping_rates.json?" + params);
    if (!rates.ok) return fallbackResult("shipping lookup failed");
    const payload = await rates.json() as { shipping_rates?: (RawRate & { currency?: string })[] };
    if (!Array.isArray(payload.shipping_rates)) return fallbackResult("invalid rates");
    if (!payload.shipping_rates.length) return { status: "unavailable", reason: "no delivery options" };
    const currency = String(snapshot.currency ?? "").toUpperCase();
    const choices = parseShippingRates({ shipping_rates: payload.shipping_rates.filter(rate => rate && String(rate.currency ?? currency).toUpperCase() === currency) }, currency);
    if (!choices.length) return fallbackResult("no usable shipping rate");
    const result: ShippingQuote = { status: "ok", source: "brand_rates", costs, options: choices, cachedAt: nowMs() };
    if (cache.size >= 2000) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: nowMs(), value: result });
    return result;
  } catch {
    return fallbackResult("shipping request failed");
  }
}
