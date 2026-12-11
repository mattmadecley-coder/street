// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { __reset, __rpc, __table } from "@/lib/supabase-rest";
import { loadAudienceRollup } from "@/lib/analytics-range";
import { mapCatalog } from "../lib/analytics-range-map.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapCatalog maps products and brands and tolerates missing data", () => {
  const out = mapCatalog({
    products: [{ slug: "p1", title: "Tee", brand: "b1", impressions: "10", clicks: 2, views: 3, outbound: 1, intentValue: "45.5" }, { title: "no slug" }],
    brands: [{ brand: "b1", impressions: 100, clicks: 9, views: 12, outbound: 4, uniqueSessions: "30", intentValue: 120.25 }, { impressions: 1 }],
  });
  assert.equal(out.products.length, 1);
  assert.equal(out.products[0].slug, "p1");
  assert.equal(out.products[0].intentValue, 45.5);
  assert.deepEqual(out.brands, [{ brand: "b1", impressions: 100, clicks: 9, views: 12, outbound: 4, uniqueSessions: 30, intentValue: 120.25 }]);
  assert.deepEqual(mapCatalog(null), { products: [], brands: [] });
});

test("Products & brands reads the SQL summary and keeps raw performance only as the fallback", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /catalog: needsCatalog/);
  assert.match(page, /const catalog = audienceLoad\?\.catalog \?\? null;/);
  assert.match(page, /const products = discovery \? discovery\.products : catalog \? catalog\.products :/);
  assert.match(page, /const brands = catalog \? catalog\.brands : needsCatalog \? brandPerformance\(events, outboundClicks\) : \[\];/);
  assert.match(read("lib/analytics-range.ts"), /rpc\/analytics_catalog_summary/);
});

test("analytics_catalog_summary is service-role only, bounded and excludes flagged visitors", () => {
  const sql = read("supabase/migrations/20261217_catalog_summary.sql");
  assert.match(sql, /set statement_timeout = '30s'/);
  assert.match(sql, /analytics_human_visitors\(p_tz, p_from, p_to, p_extra\)/);
  assert.match(sql, /e\.excluded is false/);
  assert.match(sql, /c\.excluded is false/);
  assert.match(sql, /limit 30/);
  assert.match(sql, /grant execute on function public\.analytics_catalog_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)/);
});

const NOW = Date.parse("2026-12-11T17:00:00Z");
const range = (from, to) => ({
  startMs: Date.parse(`${from}T05:00:00Z`), endMs: Date.parse(`${to}T05:00:00Z`) + 86_400_000,
  startDateInput: from, endDateInput: to, timeZone: "America/New_York", hourly: false, compare: null,
});
function seed(catalog) {
  __reset();
  __table("site_events", [{ created_at: "2026-09-01T00:00:00Z" }]);
  const days = [];
  for (let d = Date.parse("2026-09-01"); d <= Date.parse("2026-12-10"); d += 86_400_000) days.push({ tz: "America/New_York", day: new Date(d).toISOString().slice(0, 10), rollup_version: 2 });
  __table("analytics_daily", days);
  __rpc("analytics_range_summary", () => ({ trend: [], top: [] }));
  __rpc("analytics_audience_summary", () => ({ total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] }));
  __rpc("analytics_audience_mix", () => ({ sources: [], devices: [] }));
  __rpc("analytics_overview_funnel", () => ({}));
  __rpc("analytics_catalog_summary", catalog);
}

test("a failing analytics_catalog_summary hands the page back to the raw read instead of showing empty tables", async () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(" "));
  try {
    seed(() => { throw new Error("canceling statement due to statement timeout"); });
    assert.equal(await loadAudienceRollup(range("2026-11-12", "2026-12-10"), NOW, { catalog: true }), null);
    assert.ok(warnings.some((w) => /falling back to raw events.*statement timeout/.test(w)), warnings.join("|"));
  } finally {
    console.warn = warn;
  }
});

test("a working analytics_catalog_summary is returned only when asked for", async () => {
  let called = 0;
  seed(() => { called += 1; return { products: [{ slug: "p", title: "P", brand: "b", impressions: 1, clicks: 0, views: 0, outbound: 0, intentValue: 0 }], brands: [{ brand: "b", impressions: 1, clicks: 0, views: 0, outbound: 0, uniqueSessions: 1, intentValue: 0 }] }; });
  const withCatalog = await loadAudienceRollup(range("2026-11-11", "2026-12-09"), NOW, { catalog: true });
  assert.ok(withCatalog);
  assert.equal(withCatalog.catalog.products[0].slug, "p");
  assert.equal(withCatalog.catalog.brands[0].brand, "b");
  assert.equal(called, 1);
  const without = await loadAudienceRollup(range("2026-11-10", "2026-12-08"), NOW, {});
  assert.ok(without);
  assert.equal(without.catalog, undefined);
  assert.equal(called, 1, "other tabs must not call the catalog function");
});