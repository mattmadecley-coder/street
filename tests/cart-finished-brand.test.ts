// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// After a shopper checks out with one brand, they can drop just that brand's lines from the cart.
test("cart context removes only the lines of one brand", () => {
  const source = readFileSync("components/cart-context.tsx", "utf8");
  assert.match(source, /removeBrand: \(brandSlug: string\) => void;/);
  assert.match(source, /removeBrand\(brandSlug\) \{ setItems\(\(current\) => current\.filter\(\(item\) => item\.brandSlug !== brandSlug\)\); \}/);
});

test("cart page offers a per-brand finished action next to each brand checkout link", () => {
  const source = readFileSync("app/cart/page.tsx", "utf8");
  assert.match(source, /onClick=\{\(\) => removeBrand\(group\.brandSlug\)\}/);
  assert.match(source, /className="brand-checkout-item"/);
  // The analytics count reflects the lines actually sent to the brand, not sold-out ones.
  assert.match(source, /itemCount: group\.buyableCount/);
});

test("cart tap targets are at least 44px", () => {
  const css = readFileSync("app/commerce.css", "utf8");
  assert.match(css, /\.cart-page \.text-button,\.cart-page \.cart-quantity button\{min-height:44px;min-width:44px\}/);
});
