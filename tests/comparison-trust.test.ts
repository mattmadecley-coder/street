// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { shouldShowComparison } from "@/lib/comparison-trust";

test("comparison is shown when the rows were not cut off", () => {
  assert.equal(shouldShowComparison({ truncated: false, usingRollup: false }), true);
});
test("comparison is hidden when raw rows were cut off (the previous period is the missing part)", () => {
  assert.equal(shouldShowComparison({ truncated: true, usingRollup: false }), false);
});
test("comparison from the daily roll-up is complete even if raw rows were cut", () => {
  assert.equal(shouldShowComparison({ truncated: true, usingRollup: true }), true);
});
