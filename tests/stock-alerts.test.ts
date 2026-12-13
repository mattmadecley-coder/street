// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test from "node:test";
import { isBackInStock, parseAlertRequest, renderRestockEmail } from "../lib/stock-alerts.ts";

const ID = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

test("a valid request is cleaned and an invalid one is refused", () => {
  const ok = parseAlertRequest({ email: "  Shopper@Example.COM ", productId: ID, variantId: "v-1" });
  assert.deepEqual(ok, { ok: true, value: { productId: ID, variantKey: "v-1", email: "shopper@example.com" } });
  assert.equal(parseAlertRequest({ email: "nope", productId: ID }).ok, false);
  assert.equal(parseAlertRequest({ email: "a@b.co", productId: "not-an-id" }).ok, false);
  assert.equal(parseAlertRequest(null).ok, false);
  assert.equal(parseAlertRequest({ email: "a@b.co", productId: ID }).value.variantKey, "");
});

const product = (overrides = {}) => ({
  title: "Tee", handle: "tee", stock_status: "sold_out", is_active: true, is_hidden: false, deleted_at: null,
  brands: { slug: "alpha", name: "Alpha" },
  product_variants: [{ external_id: "s", available: false }, { external_id: "m", available: true }],
  ...overrides,
});

test("whole-product alerts follow the product's stock, size alerts follow that size", () => {
  assert.equal(isBackInStock({ variant_key: "", products: product() }), false);
  assert.equal(isBackInStock({ variant_key: "", products: product({ stock_status: "in_stock" }) }), true);
  assert.equal(isBackInStock({ variant_key: "m", products: product() }), true);
  assert.equal(isBackInStock({ variant_key: "s", products: product() }), false);
  assert.equal(isBackInStock({ variant_key: "xl", products: product() }), false, "a size that no longer exists never fires");
});

test("hidden, removed or missing products never fire an alert", () => {
  assert.equal(isBackInStock({ variant_key: "", products: product({ stock_status: "in_stock", is_hidden: true }) }), false);
  assert.equal(isBackInStock({ variant_key: "", products: product({ stock_status: "in_stock", is_active: false }) }), false);
  assert.equal(isBackInStock({ variant_key: "", products: product({ stock_status: "in_stock", deleted_at: "2026-01-01" }) }), false);
  assert.equal(isBackInStock({ variant_key: "", products: null }), false);
});

test("the restock email escapes names and links to the item", () => {
  const mail = renderRestockEmail({ title: "Tee <b>", brandName: "A&B", url: "https://x.test/products/a--tee" });
  assert.match(mail.subject, /Back in stock/);
  assert.ok(mail.html.includes("Tee &lt;b&gt;"));
  assert.ok(mail.html.includes("A&amp;B"));
  assert.ok(mail.text.includes("https://x.test/products/a--tee"));
});
