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
    if (u.endsWith("/localization")) return new Response("{}");
    if (u.endsWith("/cart.js")) return Response.json({currency:"USD",items:[{variant_id:111,quantity:1,original_price:9000}]});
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
  assert.equal(calls.length, 4);
  await getShippingQuote({ ...base, address: { ...base.address, zip: "30043" }, fetchImpl: fakeFetch(calls) });
  assert.equal(calls.length, 4, "same ZIP and cart must not call the brand again");
});

test("can verify merchandise prices before an address exists", async () => {
  clearShippingQuoteCache();
  const result = await getShippingQuote({ ...base, address: { country: "US", province: "Georgia", zip: "" }, verifyCostsOnly: true, fetchImpl: fakeFetch([]) });
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.source, "brand_rates");
    assert.deepEqual(result.costs, { "111": 9000 });
    assert.deepEqual(result.options, []);
  }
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

test("cache key ignores cart order and uses the full ZIP for US addresses", () => {
  const a = quoteCacheKey("h", [{ variantId: "2", quantity: 1 }, { variantId: "1", quantity: 2 }], { country: "US", zip: "30043" });
  const b = quoteCacheKey("h", [{ variantId: "1", quantity: 2 }, { variantId: "2", quantity: 1 }], { country: "US", zip: "30044" });
  assert.notEqual(a, b);
  assert.equal(a, quoteCacheKey("h", [{ variantId:"1",quantity:2 },{ variantId:"2",quantity:1 }], {country:"US",zip:"30043"}));
});

test("selects the US market, checks cart contents and rejects non-USD prices", async () => {
  clearShippingQuoteCache();
  const calls: string[] = [];
  const mock = fakeFetch(calls,{rates:{shipping_rates:[{price:"7.99",currency:"EUR"}]}});
  const result = await getShippingQuote({...base, address:{country:"US",zip:"30303"}, fetchImpl: async (url,init)=>{
    if(String(url).endsWith("/localization")) {
      assert.equal(new URLSearchParams(String(init?.body)).get("country_code"),"US");
    }
    return mock(url,init);
  }});
  assert.equal(result.status,"unavailable");
  assert.match(calls[0],/localization$/);
  assert.equal((await getShippingQuote({...base,items:[{variantId:"222",quantity:1}],fetchImpl:fakeFetch([])})).status,"unavailable");
});

test("empty options never use fallback, and a failed quote cannot poison the next lookup", async () => {
  clearShippingQuoteCache();
  const first = await getShippingQuote({...base,fetchImpl:fakeFetch([],{rates:{shipping_rates:[]}}),fallback:{name:"flat",priceCents:100}});
  assert.equal(first.status,"unavailable");
  const calls:string[]=[];
  const second=await getShippingQuote({...base,fetchImpl:fakeFetch(calls)});
  assert.equal(second.status,"ok");
  await getShippingQuote({...base,fresh:true,fetchImpl:fakeFetch(calls)});
  assert.equal(calls.length,8);
  assert.equal(parseShippingRates({shipping_rates:[{price:null},{price:""},{price:false},{price:"0.00"}]}).length,1);
});

test("checkout waits for a complete ZIP, then uses the configured fallback when a brand is unreachable", async () => {
  const { priceShipping } = await import("@/lib/checkout-data");
  const brand = {slug:"shop", flatRateCents:null as number | null};
  const groups = [{brandSlug:"shop",lines:[{variantId:"123",quantity:1}],storeUrl:"https://shop.example"}];
  const settings = {defaultShippingCents:1500,defaultShippingName:"Estimate"};
  const quote = async (postalCode:string) => priceShipping(groups as any,[{brand}] as any,{country:"US",postalCode},settings as any);
  const original = globalThis.fetch;
  let calls=0;
  try {
    globalThis.fetch = async () => {calls++; throw new Error("offline");};
    assert.equal((await quote("303")).shop,null);
    assert.equal(calls,0);
    assert.equal((await quote("30303")).shop?.cents, 1500);
    assert.ok(calls>0);
    brand.flatRateCents=0;
    assert.equal((await quote("30303")).shop?.cents, 0);
  } finally {globalThis.fetch=original;}
});
