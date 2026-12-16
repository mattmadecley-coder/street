// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test from "node:test";
import {
  brandShipsTo,
  fallbackShipping,
  finishQuote,
  MAX_LINE_QUANTITY,
  planCart,
  shipsLine,
  type BrandRules,
  type ProductRecord,
  type VariantRecord,
} from "@/lib/checkout-quote";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";

const brand = (overrides: Partial<BrandRules> = {}): BrandRules => ({
  slug: "alpha", name: "Alpha", storeUrl: "https://alpha.example", active: true, resaleEnabled: true,
  shipCountries: null, flatRateCents: null, flatRateName: null, shipDaysMin: null, shipDaysMax: null, ...overrides,
});
const variant = (id: string, title: string, price: number, streetPrice: number | null, available = true): VariantRecord => ({
  externalId: id, title, price, streetPrice, streetCompareAtPrice: null, available, imageUrl: null,
});
const product = (overrides: Partial<ProductRecord> = {}): ProductRecord => ({
  id: P1, handle: "tee", title: "Tee", description: "", tags: [], sourceUrl: "https://alpha.example/products/tee", image: "https://img/tee.jpg",
  price: 50, streetPrice: 60, stockStatus: "in_stock", active: true, hidden: false, deleted: false,
  stored: { type: null, shipDaysMin: null, shipDaysMax: null, note: null, manual: false },
  brand: brand(), variants: [], ...overrides,
});

test("an empty cart cannot be bought", () => {
  const plan = planCart([], [], "US");
  assert.equal(plan.issues[0].code, "empty");
  assert.equal(plan.lines.length, 0);
});

test("charges the stored Street price and keeps the brand's price for purchasing", () => {
  const plan = planCart([{ productId: P1, quantity: 2 }], [product()], "US");
  assert.deepEqual(plan.issues, []);
  const [line] = plan.lines;
  assert.equal(line.unitCents, 6000);
  assert.equal(line.brandUnitCents, 5000);
  assert.equal(line.lineCents, 12000);
  assert.equal(plan.groups[0].subtotalCents, 12000);
  assert.equal(plan.groups[0].brandSubtotalCents, 10000);
});

test("a row without a stored Street price falls back to the store markup", () => {
  const plan = planCart([{ productId: P1, quantity: 1 }], [product({ streetPrice: null })], "US");
  assert.equal(plan.lines[0].unitCents, 6000);
});

test("the shopper's browser cannot set the price", () => {
  const plan = planCart([{ productId: P1, quantity: 1, seenPriceCents: 1 } as never], [product()], "US");
  assert.equal(plan.lines[0].unitCents, 6000);
});

test("warns when the price went up since the shopper saw it, and stays quiet when it went down", () => {
  const up = planCart([{ productId: P1, quantity: 1, seenPriceCents: 5000 }], [product()], "US");
  assert.deepEqual(up.priceIncreases.map((p) => [p.fromCents, p.toCents]), [[5000, 6000]]);
  const down = planCart([{ productId: P1, quantity: 1, seenPriceCents: 7000 }], [product()], "US");
  assert.equal(down.priceIncreases.length, 0);
});

test("several sizes: one must be chosen; a single size is picked for the shopper", () => {
  const sized = product({ variants: [variant("1", "S", 50, 60), variant("2", "M", 50, 60)] });
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [sized], "US").issues[0].code, "choose_size");
  const chosen = planCart([{ productId: P1, variantId: "2", quantity: 1 }], [sized], "US");
  assert.deepEqual(chosen.issues, []);
  assert.equal(chosen.lines[0].variantLabel, "M");
  const single = product({ variants: [variant("9", "Default Title", 50, 60)] });
  const auto = planCart([{ productId: P1, quantity: 1 }], [single], "US");
  assert.equal(auto.lines[0].variantId, "9");
  assert.equal(auto.lines[0].variantLabel, "");
});

test("a size that was removed or is sold out is refused", () => {
  const sized = product({ variants: [variant("1", "S", 50, 60), variant("2", "M", 50, 60, false)] });
  assert.equal(planCart([{ productId: P1, variantId: "2", quantity: 1 }], [sized], "US").issues[0].code, "sold_out");
  assert.equal(planCart([{ productId: P1, variantId: "404", quantity: 1 }], [sized], "US").issues[0].code, "not_found");
});

test("a product with no sizes is still sold, and the shopper's note travels with it", () => {
  const plan = planCart([{ productId: P1, quantity: 1, note: "  medium   please " }], [product()], "US");
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.lines[0].variantId, null);
  assert.equal(plan.lines[0].note, "medium please");
  const soldOut = planCart([{ productId: P1, quantity: 1 }], [product({ stockStatus: "sold_out" })], "US");
  assert.equal(soldOut.issues[0].code, "sold_out");
});

test("quantity must be a whole number from 1 to the limit", () => {
  for (const quantity of [0, -1, 1.5, MAX_LINE_QUANTITY + 1]) {
    assert.equal(planCart([{ productId: P1, quantity }], [product()], "US").issues[0].code, "quantity", String(quantity));
  }
  assert.deepEqual(planCart([{ productId: P1, quantity: MAX_LINE_QUANTITY }], [product()], "US").issues, []);
});

test("hidden, deleted, inactive or unknown products and paused brands cannot be bought", () => {
  for (const changed of [{ hidden: true }, { deleted: true }, { active: false }]) {
    assert.equal(planCart([{ productId: P1, quantity: 1 }], [product(changed)], "US").issues[0].code, "not_found");
  }
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [], "US").issues[0].code, "not_found");
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [product({ brand: brand({ resaleEnabled: false }) })], "US").issues[0].code, "unavailable");
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [product({ brand: brand({ active: false }) })], "US").issues[0].code, "unavailable");
});

test("a brand that limits countries blocks the others; no list means worldwide", () => {
  const limited = product({ brand: brand({ shipCountries: ["us", "ca"] }) });
  assert.deepEqual(planCart([{ productId: P1, quantity: 1 }], [limited], "CA").issues, []);
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [limited], "DE").issues[0].code, "country");
  assert.equal(brandShipsTo(brand({ shipCountries: [] }), "JP"), true);
  assert.equal(brandShipsTo(brand({ shipCountries: null }), "JP"), true);
});

test("items are grouped by brand and shipping is added once per brand", () => {
  const products = [
    product({ id: P1, price: 50, streetPrice: 60 }),
    product({ id: P2, handle: "hat", title: "Hat", price: 30, streetPrice: 36, brand: brand({ slug: "beta", name: "Beta" }) }),
    product({ id: P3, handle: "socks", title: "Socks", price: 10, streetPrice: 12 }),
  ];
  const plan = planCart([{ productId: P1, quantity: 1 }, { productId: P2, quantity: 1 }, { productId: P3, quantity: 2 }], products, "US");
  assert.equal(plan.groups.length, 2);
  const quote = finishQuote(plan, {
    alpha: { name: "Standard", cents: 800, source: "flat", daysMin: 3, daysMax: 5 },
    beta: { name: "Standard", cents: 1000, source: "default", daysMin: null, daysMax: null },
  }, "US");
  assert.equal(quote.subtotalCents, 6000 + 3600 + 2400);
  assert.equal(quote.shippingCents, 1800);
  assert.equal(quote.processingFeeCents, 444);
  assert.equal(quote.totalCents, 14244);
  assert.deepEqual(quote.issues, []);
  assert.equal(quote.dutiesApply, false);
});

test("a brand with no shipping price blocks payment; a closed store blocks it; outside the US means duties", () => {
  const plan = planCart([{ productId: P1, quantity: 1 }], [product()], "US");
  assert.equal(finishQuote(plan, {}, "US").issues.some((i) => i.code === "shipping"), true);
  const closed = finishQuote(plan, { alpha: { name: "S", cents: 0, source: "flat", daysMin: null, daysMax: null } }, "US", 0, { checkoutEnabled: false });
  assert.equal(closed.issues[0].code, "closed");
  const abroad = finishQuote(planCart([{ productId: P1, quantity: 1 }], [product()], "GB"), { alpha: { name: "S", cents: 500, source: "flat", daysMin: null, daysMax: null } }, "GB");
  assert.equal(abroad.dutiesApply, true);
});

test("shipping falls back to the brand's flat rate, then to the $8 store fallback", () => {
  const settings = { defaultShippingCents: 995, defaultShippingName: "Standard shipping" };
  assert.deepEqual(fallbackShipping({ flatRateCents: 700, flatRateName: " Ground ", shipDaysMin: 2, shipDaysMax: 4 }, settings), { name: "Ground", cents: 700, source: "flat", daysMin: 2, daysMax: 4 });
  assert.equal(fallbackShipping({ flatRateCents: 0, flatRateName: null, shipDaysMin: null, shipDaysMax: null }, settings).cents, 0);
  assert.deepEqual(fallbackShipping({ flatRateCents: null, flatRateName: null, shipDaysMin: null, shipDaysMax: null }, settings), { name: "Standard shipping", cents: 800, source: "default", daysMin: null, daysMax: null });
});

test("pre-order wording: weeks for long waits, days for short, nothing for normal items", () => {
  assert.equal(shipsLine({ type: "in_stock", shipDaysMin: null, shipDaysMax: null, note: null }), null);
  assert.equal(shipsLine({ type: "preorder", shipDaysMin: 20, shipDaysMax: 30, note: null }), "Pre-order: ships in 4-6 weeks");
  assert.equal(shipsLine({ type: "made_to_order", shipDaysMin: 5, shipDaysMax: 7, note: null }), "Made to order: ships in 5-7 business days");
  assert.equal(shipsLine({ type: "preorder", shipDaysMin: null, shipDaysMax: null, note: "ships in March" }), "Pre-order: ships in March");
  assert.equal(shipsLine({ type: "preorder", shipDaysMin: null, shipDaysMax: null, note: null }), "Pre-order: ships later");
});

test("a pre-order in the cart is flagged so checkout asks the shopper to confirm", () => {
  const preorder = product({ title: "Hoodie (Pre-order)", tags: ["preorder"], stored: { type: "preorder", shipDaysMin: 20, shipDaysMax: 30, note: null, manual: true } });
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [preorder], "US").hasPreorder, true);
  assert.equal(planCart([{ productId: P1, quantity: 1 }], [product()], "US").hasPreorder, false);
});
