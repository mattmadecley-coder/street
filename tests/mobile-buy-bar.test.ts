// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Phones show a sticky bar with its own Buy Now link. It must carry the chosen size like the in-page button does.
test("mobile purchase bar builds its Buy Now target from the selected variant", () => {
  const source = readFileSync("components/product-detail-panel.tsx", "utf8");
  const bar = source.slice(source.indexOf("mobile-purchase-bar"));
  assert.match(bar, /buyNowTarget\(product\.sourceUrl, selectedVariant\?\.externalId\)/);
  assert.doesNotMatch(bar, /encodeURIComponent\(product\.sourceUrl\)/);
  assert.match(bar, /source=product_mobile_bar/);
});
