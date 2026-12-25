import assert from "node:assert/strict";
import test from "node:test";
import { checkoutCountryCodes, isAddressComplete, isPostalValid, normalizePostalCode } from "@/lib/checkout-destination";
import { cleanDestination, supportedCountriesForCart } from "@/lib/checkout-data";
import { cleanShipTo } from "@/lib/orders";
import { clearShippingQuoteCache } from "@/lib/shipping-quote";
import { clearCommerceSettingsCache } from "@/lib/commerce-settings";
import { POST } from "../app/api/checkout/quote/route";
import * as db from "./fakes/supabase-rest";

const US = { country: "US", state: "GA", postalCode: "303031234", name: "Synthetic Tester", line1: "123 Synthetic Ave", line2: "", phone: "", city: "Test City" };
const CA = { ...US, country: "CA", state: "ON", postalCode: "k1a0b1" };
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const input = [{ productId: P1, variantId: "111", quantity: 1 }];

function product(id = P1, countries: string[] | null = ["US", "CA"]) {
  return {
    id, handle: "sample", title: "Synthetic tee", description: "", tags: [], source_url: "https://brand.example/products/sample", primary_image_url: null,
    price: 90, street_price: 108, street_price_override: null, stock_status: "in_stock", is_active: true, is_hidden: false, deleted_at: null,
    brands: { slug: id === P1 ? "example" : "example2", name: "Synthetic brand", store_url: "https://brand.example", is_active: true, resale_enabled: true, deleted_at: null, ship_countries: countries, ship_flat_rate_cents: null, ship_flat_rate_name: null, ship_days_min: null, ship_days_max: null, markup_pct: 20 },
    product_variants: [{ external_id: "111", title: "M", price: 90, street_price: 108, street_compare_at_price: null, available: true, image_url: null }],
  };
}
function seed(countries: string[] | null = ["US", "CA"], second?: string[]) {
  db.__reset(); clearShippingQuoteCache(); clearCommerceSettingsCache();
  db.__table("commerce_settings", []);
  db.__table("products", [product(P1, countries), ...(second ? [product(P2, second)] : [])]);
}
function mockProvider(options: { unavailable?: boolean; noOptions?: boolean } = {}) {
  const calls: string[] = [];
  const mock = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    assert.match(u, /^https:\/\/brand\.example\//, "fixture must never call real services");
    calls.push(u);
    if (options.unavailable) throw new Error("fixture offline");
    if (u.endsWith("/localization")) {
      assert.ok(["US", "CA"].includes(new URLSearchParams(String(init?.body)).get("country_code") ?? ""));
      return new Response("{}");
    }
    if (u.endsWith("/cart/add.js")) return new Response("{}", { headers: { "set-cookie": "cart=synthetic; Path=/; HttpOnly" } });
    if (u.endsWith("/cart.js")) return Response.json({ currency: "USD", items: [{ variant_id: 111, quantity: 1, original_price: 9000 }] });
    assert.match(u, /\/cart\/shipping_rates\.json\?/);
    return Response.json({ shipping_rates: options.noOptions ? [] : [{ name: "Standard", code: "standard", price: "10.00" }] });
  };
  return { calls, mock: mock as typeof fetch };
}
async function quote(address: unknown, items = input) {
  const response = await POST(new Request("https://street.example/api/checkout/quote", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, destination: address }),
  }));
  assert.equal(response.status, 200);
  return response.json();
}

test("US ZIP and Canadian postal format are normalized consistently at quote and payment boundaries", () => {
  assert.equal(normalizePostalCode("US", "303031234"), "30303-1234");
  assert.equal(normalizePostalCode("US", " 30303 1234 "), "30303-1234");
  assert.equal(normalizePostalCode("CA", "k1a0b1"), "K1A 0B1");
  assert.equal(cleanDestination(US).postalCode, "30303-1234");
  assert.equal(cleanShipTo(CA)?.postalCode, "K1A 0B1");
  for (const [country, postalCode] of [["US", "303"], ["US", "30303-123456"], ["CA", "K1A 0"], ["CA", "D1A 0B1"], ["US", "K1A0B1"], ["ZZ", "30303"]]) {
    assert.equal(isPostalValid(country, postalCode), false);
    const address = { ...US, country, postalCode };
    assert.equal(isAddressComplete(address), false);
    assert.equal(cleanShipTo(address), null);
  }
  assert.equal(isAddressComplete({ ...CA, state: "" }), false);
  assert.equal(isAddressComplete(CA), true);
  assert.equal(isAddressComplete(US), true);
  assert.ok(checkoutCountryCodes.includes("CA"));
  assert.ok(!checkoutCountryCodes.includes("ZZ"));
});

test("real checkout quote endpoint accepts normalized US ZIP+4 and Canadian postcodes using fake providers", async () => {
  seed();
  const original = globalThis.fetch;
  const { calls, mock } = mockProvider();
  globalThis.fetch = mock;
  try {
    const usa = await quote(US);
    assert.equal(usa.shippingOutcome, "quoted");
    assert.equal(usa.quote.shippingCents, 1000);
    assert.deepEqual(usa.quote.supportedCountries, ["CA", "US"]);
    assert.equal(usa.quote.dutiesApply, false);
    const canada = await quote(CA);
    assert.equal(canada.shippingOutcome, "quoted");
    assert.equal(canada.quote.shippingCents, 1000);
    assert.equal(canada.quote.country, "CA");
    assert.equal(canada.quote.dutiesApply, true);
    assert.ok(calls.some(url => new URL(url).searchParams.get("shipping_address[zip]") === "30303-1234"));
    assert.ok(calls.some(url => new URL(url).searchParams.get("shipping_address[zip]") === "K1A 0B1"));
  } finally { globalThis.fetch = original; }
});
test("invalid/partial postal never triggers a provider quote; valid configured US/CA fall back during outage", async () => {
  seed();
  const original = globalThis.fetch;
  const { calls, mock } = mockProvider({ unavailable: true });
  globalThis.fetch = mock;
  try {
    const a = await quote({ ...US, postalCode: "303" });
    const b = await quote({ ...CA, postalCode: "K1A0" });
    assert.equal(a.shippingOutcome, "not_requested");
    assert.equal(b.shippingOutcome, "not_requested");
    assert.equal(a.quote.groups[0].shipping, null);
    assert.equal(b.quote.groups[0].shipping, null);
    assert.equal(calls.length, 0);
    for (const address of [US, CA]) {
      const result = await quote(address);
      assert.equal(result.shippingOutcome, "fallback");
      assert.equal(result.quote.shippingCents, 800);
    }
    assert.ok(calls.length);
  } finally { globalThis.fetch = original; }
});
test("brand country intersection controls chooser and cannot be bypassed by sending a country manually", async () => {
  seed(["US", "CA"], ["CA"]);
  const original = globalThis.fetch;
  const { mock } = mockProvider({ unavailable: true });
  globalThis.fetch = mock;
  try {
    const cart = [...input, { productId: P2, variantId: "111", quantity: 1 }];
    const result = await quote(US, cart);
    assert.deepEqual(result.quote.supportedCountries, ["CA"]);
    assert.equal(result.shippingOutcome, "cart_issue");
    assert.equal(result.quote.issues.some((issue: { code: string }) => issue.code === "country"), true);
    const allowed = await quote(CA, cart);
    assert.equal(allowed.quote.issues.length, 0);
    assert.equal(allowed.shippingOutcome, "fallback");
  } finally { globalThis.fetch = original; }
});
test("explicit no-delivery response never becomes a fallback; unconfigured foreign market must return a live rate", async () => {
  const original = globalThis.fetch;
  try {
    seed();
    globalThis.fetch = mockProvider({ noOptions: true }).mock;
    const none = await quote(CA);
    assert.equal(none.shippingOutcome, "unavailable");
    assert.equal(none.quote.groups[0].shipping, null);
    seed(null);
    globalThis.fetch = mockProvider({ unavailable: true }).mock;
    const unverified = await quote(CA);
    assert.equal(unverified.shippingOutcome, "unavailable");
    assert.equal(unverified.quote.groups[0].shipping, null);
  } finally { globalThis.fetch = original; }
});
