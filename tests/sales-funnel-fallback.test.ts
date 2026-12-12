// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The roll-up returns null whenever a completed day is missing from analytics_daily (the morning gap before the
// daily job runs, or a database without it). The Sales funnel must then read raw events instead of showing 0 sessions.
test("sales page falls back to raw events when the roll-up cannot answer", () => {
  const source = readFileSync("app/admin/analytics/sales/page.tsx", "utf8");
  assert.match(source, /async function loadRawFunnel/);
  assert.match(source, /const raw = funnelRollup \? null : await loadRawFunnel\(range\)/);
  assert.match(source, /const stats = funnelRollup\?\.stats \?\? raw\?\.stats/);
  assert.match(source, /funnelRollup\?\.estimatedValue \?\? raw\?\.estimatedValue \?\? 0/);
});
