// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The compact outbound-click read feeds the Overview funnel, which groups clicks by source_component.
test("the light outbound click projection includes source_component", () => {
  const source = readFileSync("lib/analytics.ts", "utf8");
  const line = source.split("\n").find((entry) => entry.startsWith("const LIGHT_CLICK_SELECT"));
  assert.ok(line, "LIGHT_CLICK_SELECT not found");
  assert.match(line, /source_component/);
});
