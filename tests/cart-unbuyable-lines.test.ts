// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Sold-out and unlisted lines must not be carried into the brand's cart link or counted in its handoff note.
test("cart page leaves sold-out and unlisted lines out of the brand checkout link and count", () => {
  const source = readFileSync("app/cart/page.tsx", "utf8");
  assert.match(source, /function isUnbuyable/);
  assert.match(source, /items\.filter\(\(item\) => !isUnbuyable\(live\[item\.key\]\)\)/);
  assert.match(source, /brandCartLink\(items\[0\]\.sourceUrl, buyable\.map/);
  assert.match(source, /brandHandoffNote\(group\.brandName, group\.buyableCount, group\.transfersCart\)/);
});
