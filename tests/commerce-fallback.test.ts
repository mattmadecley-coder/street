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

function seed(commerce) {
  __reset();
  __table("site_events", [{ created_at: "2026-09-01T00:00:00Z" }]);
  const days = [];
  for (let d = Date.parse("2026-09-01"); d <= Date.parse("2026-12-10"); d += 86_400_000) days.push({ tz: "America/New_York", day: new Date(d).toISOString().slice(0, 10), rollup_version: 2 });
  __table("analytics_daily", days);
  __rpc("analytics_range_summary", () => ({ trend: [], top: [] }));
  __rpc("analytics_audience_summary", () => ({ total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] }));
  __rpc("analytics_audience_mix", () => ({ sources: [], devices: [] }));
  __rpc("analytics_overview_funnel", () => ({}));
  __rpc("analytics_commerce_summary", commerce);
}

test("a failing analytics_commerce_summary hands the page back to the raw read instead of showing zeros", async () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(" "));
  try {
    seed(() => { throw new Error("canceling statement due to statement timeout"); });
    const result = await loadAudienceRollup(range("2026-11-12", "2026-12-10"), NOW, { commerce: true });
    assert.equal(result, null);
    assert.ok(warnings.some((w) => /falling back to raw events.*statement timeout/.test(w)), warnings.join("|"));
  } finally {
    console.warn = warn;
  }
});

test("a working analytics_commerce_summary is mapped onto the Bag & checkout tiles", async () => {
  seed(() => ({ bagAdds: 5, bagAddSessions: 4, blocked: 1, checkoutClicks: 2, checkoutSessions: 2, checkoutShoppers: 2, checkoutIntentValue: 99.5, addByBrand: [["a", 5]], checkoutByBrand: [["a", 2]], outboundByBrand: [] }));
  const result = await loadAudienceRollup(range("2026-11-11", "2026-12-09"), NOW, { commerce: true });
  assert.ok(result, "roll-up should be available when every completed day is covered");
  assert.equal(result.commerce.bagAdds, 5);
  assert.equal(result.commerce.checkoutIntentValue, 99.5);
  assert.deepEqual(result.commerce.checkoutByBrand, [["a", 2]]);
});

test("without the commerce flag the commerce function is not called (other tabs stay as they were)", async () => {
  let called = 0;
  seed(() => { called += 1; return {}; });
  const result = await loadAudienceRollup(range("2026-11-10", "2026-12-08"), NOW, {});
  assert.ok(result);
  assert.equal(result.commerce, undefined);
  assert.equal(called, 0);
});