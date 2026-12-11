// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCartItems, cartCheckNote, effectiveLinePrice, isUuid, isVariantId } from "@/lib/cart-check";

const P = "11111111-1111-4111-8111-111111111111";
const product = { id: P, price: 100, stock_status: "in_stock", is_active: true, is_hidden: false };
const variants = [{ product_id: P, external_id: "111", price: 120, available: true }, { product_id: P, external_id: "222", price: 100, available: false }];

test("unchanged price and in stock is ok", () => {
  const r = evaluateCartItems([{ key: "a", productId: P, variantId: "111", price: 120 }], [product], variants);
  assert.equal(r.a.status, "ok");
  assert.equal(cartCheckNote(120, r.a), null);
});
test("a changed price is reported with the new price and counts at the new price", () => {
  const r = evaluateCartItems([{ key: "a", productId: P, variantId: "111", price: 100 }], [product], variants);
  assert.equal(r.a.status, "price_changed");
  assert.equal(cartCheckNote(100, r.a), "Price changed: now $120.00 (was $100.00)");
  assert.equal(effectiveLinePrice(100, r.a), 120);
});
test("a sold-out variant and a missing variant do not count toward the total", () => {
  const r = evaluateCartItems([{ key: "s", productId: P, variantId: "222", price: 100 }, { key: "m", productId: P, variantId: "999", price: 100 }], [product], variants);
  assert.equal(r.s.status, "sold_out");
  assert.equal(r.m.status, "unlisted");
  assert.equal(effectiveLinePrice(100, r.s), 0);
  assert.equal(effectiveLinePrice(100, r.m), 0);
});
test("hidden, inactive or missing products are unlisted; single-variant lines use the product", () => {
  const hidden = { ...product, is_hidden: true };
  assert.equal(evaluateCartItems([{ key: "h", productId: P, price: 100 }], [hidden], []).h.status, "unlisted");
  assert.equal(evaluateCartItems([{ key: "x", productId: P, price: 100 }], [], []).x.status, "unlisted");
  assert.equal(evaluateCartItems([{ key: "p", productId: P, price: 100 }], [product], []).p.status, "ok");
  assert.equal(evaluateCartItems([{ key: "o", productId: P, price: 100 }], [{ ...product, stock_status: "sold_out" }], []).o.status, "sold_out");
});
test("no result means no note and the saved price", () => {
  assert.equal(cartCheckNote(50, undefined), null);
  assert.equal(effectiveLinePrice(50, undefined), 50);
});
test("input validators accept only ids", () => {
  assert.equal(isUuid(P), true); assert.equal(isUuid("1,2)"), false);
  assert.equal(isVariantId("49814103949598"), true); assert.equal(isVariantId("12;drop"), false);
});
