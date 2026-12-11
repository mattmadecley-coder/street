// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brandCartLink, buyNowTarget, shopifyVariantNumericId } from "../lib/brand-cart-link.ts";

const product = "https://brand.example/products/star-plaid-flannel";

test("only real Shopify variant ids count", () => {
  assert.equal(shopifyVariantNumericId("44612345678901"), "44612345678901");
  assert.equal(shopifyVariantNumericId("gid://shopify/ProductVariant/44612345678901"), "44612345678901");
  assert.equal(shopifyVariantNumericId("star-plaid-flannel-2"), undefined, "a handle that ends in a digit is not a variant id");
  assert.equal(shopifyVariantNumericId("SKU-123"), undefined);
  assert.equal(shopifyVariantNumericId(undefined), undefined);
  assert.equal(shopifyVariantNumericId(""), undefined);
});

test("buy now keeps the chosen option when known, and falls back to the product page", () => {
  assert.equal(buyNowTarget(product, "44612345678901"), "https://brand.example/cart/44612345678901:1");
  assert.equal(buyNowTarget(product, "44612345678901", 3), "https://brand.example/cart/44612345678901:3");
  assert.equal(buyNowTarget(product, undefined), product);
  assert.equal(buyNowTarget(product, "not-a-variant"), product);
  assert.equal(buyNowTarget("not a url", "44612345678901"), "not a url");
});

test("brand cart link carries every line, or says it cannot", () => {
  const ok = brandCartLink(product, [{ variantId: "44612345678901", quantity: 2 }, { variantId: "44612345678902", quantity: 1 }]);
  assert.deepEqual(ok, { url: "https://brand.example/cart/44612345678901:2,44612345678902:1", transfersCart: true });
  const partial = brandCartLink(product, [{ variantId: "44612345678901", quantity: 1 }, { variantId: "tee-2", quantity: 1 }]);
  assert.deepEqual(partial, { url: "https://brand.example", transfersCart: false });
  assert.deepEqual(brandCartLink(product, []), { url: "https://brand.example", transfersCart: false });
});

test("the product page and the cart use the helper, and the buy link still goes through /api/out", () => {
  const actions = readFileSync(new URL("../components/product-purchase-actions.tsx", import.meta.url), "utf8");
  assert.match(actions, /buyNowTarget\(product\.sourceUrl, selectedVariant\?\.externalId\)/);
  assert.match(actions, /\/api\/out\?to=\$\{encodeURIComponent\(buyTarget\)\}/);
  const cart = readFileSync(new URL("../app/cart/page.tsx", import.meta.url), "utf8");
  assert.match(cart, /brandCartLink\(/);
  assert.match(cart, /buyNowTarget\(item\.sourceUrl, item\.variantId, item\.quantity\)/);
});
