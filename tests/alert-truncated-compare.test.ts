// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAlertRules } from "../lib/admin-alert-rules.ts";
import { EMPTY_STATS } from "../lib/analytics-metrics.ts";

const base = {
  nowMs: Date.now(),
  latestEventAtMs: Date.now() - 60_000,
  current: { ...EMPTY_STATS, sessions: 100, handoffs: { ...EMPTY_STATS.handoffs, total: 10 } },
  previous: { ...EMPTY_STATS, sessions: 1000, handoffs: { ...EMPTY_STATS.handoffs, total: 100 } },
  technicalErrors: 0,
  brokenImages: 0,
  staleBrandNames: [],
};

test("a real week-over-week drop still alerts when the read is complete", () => {
  const keys = evaluateAlertRules(base).map((alert) => alert.key);
  assert.ok(keys.includes("traffic-drop"));
  assert.ok(keys.includes("outbound-drop"));
});

test("a capped read cannot raise traffic or outbound drop alerts (the older week is cut off first)", () => {
  const keys = evaluateAlertRules({ ...base, truncated: true }).map((alert) => alert.key);
  assert.ok(!keys.includes("traffic-drop"));
  assert.ok(!keys.includes("outbound-drop"));
});
