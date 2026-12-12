import assert from "node:assert/strict";
import test from "node:test";
import { clearShippingQuoteCache, getShippingQuote, parseShippingRates, quoteCacheKey } from "@/lib/shipping-quote";

const RATES = { shipping_rates: [
  { name: "Express", presentment_name: "Express", code: "Express", price: "25.00", delivery_days: [2, 3] },
  { name: "Standard", presentment_name: "Standard", code: "Standard", price: "8.00", delivery_days: [5, 8] },
  { name: "Broken", price: "abc" },
] };

function fakeFetch(calls: string[], opts: { addStatus?: number; ratesStatus?: number; rates?: unknown } = {}) {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/cart/add.js")) {
      const headers = new Headers();
      headers.append("set-cookie", "cart=abc123; path=/; HttpOnly");
      headers.append("set-cookie", "_shopify_y=zzz; path=/");
      return new Response("{}", { status: opts.addStatus ?? 200, headers });
    }
    assert.match(String((init?.headers as Record<string, string>)?.Cookie), /cart=abc123; _shopify_y=zzz/);
    return new Response(JSON.stringify(opts.rates ?? RATES), { status: opts.ratesStatus ?? 200 });
  }) as typeof fetch;
}

const base = { storeUrl: "https://shop.example.com", items: [{ variantId: "111", quantity: 1 }], address: { country: "United States", province: "Georgia", zip: "30043" }, sleep: async () => {} };

test("parses brand rates cheapest first, in cents, with transit days, skipping unusable rows", () => {
  const options = parseShippingRates(RATES);
  assert.deepEqual(options.map((o) => [o.name, o.priceCents, o.transitDaysMin, o.transitDaysMax]), [["Standard", 800, 5, 8], ["Express", 2500, 2, 3]]);
  assert.deepEqual(parseShippingRates(null), []);
  assert.deepEqual(parseShippingRates({ shipping_rates: "x" }), []);
});

test("fetches the quote with the cart cookie, then serves the repeat from cache", async () => {
  clearShippingQuoteCache();
  const calls: string[] = [];
  const first = await getShippingQuote({ ...base, fetchImpl: fakeFetch(calls) });
  assert.equal(first.status, "ok");
  if (first.status === "ok") { assert.equal(first.source, "brand_rates"); assert.equal(first.options[0].priceCents, 800); }
  assert.equal(calls.length, 2);
  await getShippingQuote({ ...base, address: { ...base.address, zip: "30044" }, fetchImpl: fakeFetch(calls) });
  assert.equal(calls.length, 2, "same ZIP area and cart must not call the brand again");
});

test("falls back to the flat rate when the brand lookup fails, and is unavailable without one", async () => {
  clearShippingQuoteCache();
  const fb = await getShippingQuote({ ...base, fallback: { name: "Flat rate", priceCents: 1000 }, fetchImpl: fakeFetch([], { ratesStatus: 404 }) });
  assert.equal(fb.status, "ok");
  if (fb.status === "ok") { assert.equal(fb.source, "fallback"); assert.equal(fb.options[0].priceCents, 1000); }
  clearShippingQuoteCache();
  const none = await getShippingQuote({ ...base, fetchImpl: fakeFetch([], { addStatus: 422 }) });
  assert.equal(none.status, "unavailable");
});

test("rejects bad input without touching the network", async () => {
  clearShippingQuoteCache();
  const calls: string[] = [];
  for (const bad of [
    { ...base, storeUrl: "http://insecure.example.com" },
    { ...base, items: [] },
    { ...base, items: [{ variantId: "1; DROP", quantity: 1 }] },
    { ...base, items: [{ variantId: "1", quantity: 0 }] },
    { ...base, address: { country: "United States", zip: "" } },
  ]) assert.equal((await getShippingQuote({ ...bad, fetchImpl: fakeFetch(calls) })).status, "unavailable");
  assert.equal(calls.length, 0);
});

test("cache key ignores cart order and uses the ZIP area for US addresses", () => {
  const a = quoteCacheKey("h", [{ variantId: "2", quantity: 1 }, { variantId: "1", quantity: 2 }], { country: "US", zip: "30043" });
  const b = quoteCacheKey("h", [{ variantId: "1", quantity: 2 }, { variantId: "2", quantity: 1 }], { country: "US", zip: "30044" });
  assert.equal(a, b);
});
