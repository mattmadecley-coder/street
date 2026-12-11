// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("alert traffic windows come from the SQL roll-up, with the raw 14-day read only as a fallback", () => {
  const src = read("lib/admin-alerts.ts");
  assert.match(src, /loadRangeRollup\(rollupRange\(window\), nowMs\)/);
  assert.match(src, /loadRangeRollup\(rollupRange\(compare\), nowMs\)/);
  // Raw rows are read only when either window is missing from the roll-up.
  assert.match(src, /useRollup \? Promise\.resolve\(\{ events: \[\], clicks: \[\], truncated: false \}\) : getAnalyticsRowsLight\(sinceIso\)/);
  assert.match(src, /currentRollup && previousRollup \? currentRollup\.stats : buildWindowStats\(/);
  assert.match(src, /currentRollup && previousRollup \? previousRollup\.stats : buildWindowStats\(/);
});

test("the two error counts stay bounded by the seven-day created_at window", () => {
  const src = read("lib/admin-alerts.ts");
  assert.equal((src.match(/created_at=gte\.\$\{encodeURIComponent\(new Date\(window\.startMs\)/g) || []).length, 2);
  assert.equal((src.match(/created_at=lt\.\$\{encodeURIComponent\(new Date\(window\.endMs\)/g) || []).length, 2);
});
