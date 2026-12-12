// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Checkout audit item: small text controls on the product page need 44px touch targets without changing the look.
test("product page controls get 44px touch targets on coarse pointers", () => {
  const css = readFileSync("app/products/[slug]/product-page.css", "utf8");
  assert.match(css, /@media \(pointer: coarse\)[\s\S]*\.product-utility-actions button \{ min-height: 44px; min-width: 44px;/);
  assert.match(css, /\.product-breadcrumbs a, \.product-brand a \{ display: inline-flex; align-items: center; min-height: 44px; \}/);
});

test("gallery dots keep their size but get a 44px tall hit area", () => {
  const css = readFileSync("components/product-gallery.module.css", "utf8");
  assert.match(css, /\.dot::after, \.dotActive::after \{ content: ""; position: absolute; inset: -19px -3px; \}/);
  assert.match(css, /\.dot, \.dotActive \{ width: 6px; height: 6px;/);
});
