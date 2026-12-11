// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../app/cart/page.tsx", import.meta.url), "utf8");

test("a sold-out or unlisted line has no Buy this item link", () => {
  assert.match(source, /isUnbuyable\(live\[item\.key\]\) \? <span className="cart-buy" aria-disabled="true">Not available<\/span>/);
});

test("a brand with no buyable lines gets no checkout link", () => {
  assert.match(source, /groups\.filter\(\(group\) => group\.buyableCount > 0\)\.map/);
});
