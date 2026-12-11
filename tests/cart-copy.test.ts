// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brandHandoffNote } from "../lib/brand-cart-link.ts";

test("the handoff note says whether the items carry over", () => {
  assert.equal(brandHandoffNote("King Spider", 1, true), "1 item will be in King Spider's cart · opens in a new tab");
  assert.equal(brandHandoffNote("King Spider", 3, true), "3 items will be in King Spider's cart · opens in a new tab");
  assert.match(brandHandoffNote("King Spider", 2, false), /Your items will not carry over/);
});

test("cart page uses the note, labels the per-item link plainly, names the number of brands", () => {
  const cart = readFileSync(new URL("../app/cart/page.tsx", import.meta.url), "utf8");
  assert.match(cart, /brandHandoffNote\(group\.brandName, group\.items\.length, group\.transfersCart\)/);
  assert.match(cart, />Buy this item ↗<\/a>/);
  assert.match(cart, /check out separately with each of the \$\{groups\.length\} brands/);
  assert.doesNotMatch(cart, /cart will transfer|Open brand website/);
});

test("the cart route has its own title and stays out of search", () => {
  const layout = readFileSync(new URL("../app/cart/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /title: "Your cart"/);
  assert.match(layout, /index: false/);
});
