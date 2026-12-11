// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { __reset, __rpc, __table } from "@/lib/supabase-rest";
import { loadAudienceRollup } from "@/lib/analytics-range";

const NOW = Date.parse("2026-12-11T17:00:00Z");
const range = (from, to) => ({
  startMs: Date.parse(`${from}T05:00:00Z`), endMs: Date.parse(`${to}T05:00:00Z`) + 86_400_000,
  startDateInput: from, endDateInput: to, timeZone: "America/New_York", hourly: false, compare: null,
});

function seed(discovery) {
  __reset();
  __table("site_events", [{ created_at: "2026-09-01T00:00:00Z" }]);
  const days = [];
  for (let d = Date.parse("2026-09-01"); d <= Date.parse("2026-12-10"); d += 86_400_000) days.push({ tz: "America/New_York", day: new Date(d).toISOString().slice(0, 10), rollup_version: 2 });
  __table("analytics_daily", days);
  __rpc("analytics_range_summary", () => ({ trend: [], top: [] }));
  __rpc("analytics_audience_summary", () => ({ total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] }));
  __rpc("analytics_audience_mix", () => ({ sources: [], devices: [] }));
  __rpc("analytics_overview_funnel", () => ({}));
  __rpc("analytics_discovery_summary", discovery);
}

async function quiet(fn) {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(" "));
  try {
    return { result: await fn(), warnings };
  } finally {
    console.warn = warn;
  }
}

test("one statement timeout is retried once and the roll-up still serves the page (no raw-event fallback)", async () => {
  let calls = 0;
  seed(() => {
    calls += 1;
    if (calls === 1) throw new Error("canceling statement due to statement timeout");
    return { searchSessions: 3, topSearches: [["hoodie", 2]] };
  });
  const { result, warnings } = await quiet(() => loadAudienceRollup(range("2026-11-12", "2026-12-10"), NOW, { discovery: true }));
  assert.ok(result, "the retry should succeed");
  assert.equal(result.discovery.searchSessions, 3);
  assert.equal(calls, 2);
  assert.ok(warnings.some((w) => /retrying once/.test(w)), warnings.join("|"));
  assert.ok(!warnings.some((w) => /falling back/.test(w)), warnings.join("|"));
});

test("a second timeout falls back to the raw read after exactly one retry", async () => {
  let calls = 0;
  seed(() => { calls += 1; throw new Error("canceling statement due to statement timeout"); });
  const { result, warnings } = await quiet(() => loadAudienceRollup(range("2026-11-13", "2026-12-10"), NOW, { discovery: true }));
  assert.equal(result, null);
  assert.equal(calls, 2);
  assert.ok(warnings.some((w) => /falling back to raw events/.test(w)));
});

test("an error that is not a statement timeout is not retried", async () => {
  let calls = 0;
  seed(() => { calls += 1; throw new Error("function analytics_discovery_summary does not exist"); });
  const { result } = await quiet(() => loadAudienceRollup(range("2026-11-14", "2026-12-10"), NOW, { discovery: true }));
  assert.equal(result, null);
  assert.equal(calls, 1);
});
