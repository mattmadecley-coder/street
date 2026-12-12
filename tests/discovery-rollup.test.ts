// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapDiscovery } from "../lib/analytics-range-map.ts";
import { TAB_DETAIL_TYPES } from "../lib/analytics-tab-rows.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapDiscovery maps the SQL JSON onto the shapes the Discovery tab renders", () => {
  const out = mapDiscovery({
    searchSessions: "12", productViewSessions: 40, outboundSessions: 7,
    topSearches: [["hoodie", 9], ["cap", "3"]], zeroSearches: [["xyz", 2]], topCategories: [["Tops", 5]],
    topComponents: [["product_grid", 100]], sorts: [["newest", 4]], filters: [["group: Apparel", 8]],
    searchGaps: [{ query: "xyz", searches: 2, totalResults: 0, zero: 2, averageResults: 0 }],
    products: [{ slug: "a--b", title: "A B", brand: "a", impressions: 10, clicks: 1, views: 3, outbound: 2, intentValue: "120.50" }],
  });
  assert.equal(out.searchSessions, 12);
  assert.deepEqual(out.topSearches, [["hoodie", 9], ["cap", 3]]);
  assert.equal(out.products[0].intentValue, 120.5);
  assert.equal(out.searchGaps[0].zero, 2);
});

test("mapDiscovery tolerates an empty or malformed result without throwing or inventing numbers", () => {
  const empty = mapDiscovery(null);
  assert.deepEqual(empty.topSearches, []);
  assert.deepEqual(empty.products, []);
  assert.equal(empty.outboundSessions, 0);
  const bad = mapDiscovery({ topSearches: "nope", products: [{ title: "no slug" }], searchGaps: [{ searches: 1 }], sorts: [[1, 2]] });
  assert.deepEqual(bad.topSearches, []);
  assert.deepEqual(bad.products, []);
  assert.deepEqual(bad.searchGaps, []);
  assert.deepEqual(bad.sorts, []);
});

test("the discovery function filters by date and event type first, then likely-human visitors, and is service-role only", () => {
  const sql = read("supabase/migrations/20261214_discovery_summary.sql");
  assert.match(sql, /small_raw as materialized/);
  assert.match(sql, /prod_raw as materialized/);
  assert.match(sql, /e\.created_at >= p_start and e\.created_at < p_end and e\.excluded is false/);
  assert.match(sql, /join h on h\.vid = r\.uid/);
  assert.match(sql, /grant execute on function public\.analytics_discovery_summary\([^)]*\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
});

test("the Discovery tab reads the roll-up and only falls back to raw events when it is unavailable", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /\(needsAudience \|\| needsOverview \|\| needsDiscovery \|\| needsCommerce \|\| needsCatalog \|\| needsHealth\) && !audienceRange\.hourly/);
  assert.match(page, /loadAudienceRollup\(audienceRange, now, \{ discovery: needsDiscovery, commerce: needsCommerce, catalog: needsCatalog, health: needsHealth \}\)/);
  for (const name of ["topSearches", "zeroSearches", "topCategories", "topComponents", "sorts", "filters", "products", "searchGaps"]) {
    assert.match(page, new RegExp(`const ${name} = discovery \\? discovery\\.${name}`), name);
  }
  const range = read("lib/analytics-range.ts");
  assert.match(range, /rpc\/analytics_discovery_summary/);
  assert.match(range, /wants\.discovery \? "d\|" : ""/);
});

test("roll-up functions carry their own 30 s statement timeout so a cold run is not cancelled at the role's 8 s", () => {
  const discovery = read("supabase/migrations/20261214_discovery_summary.sql");
  assert.match(discovery, /set statement_timeout = '30s'/);
  const timeouts = read("supabase/migrations/20261215_analytics_function_timeouts.sql");
  for (const name of ["analytics_discovery_summary", "analytics_overview_funnel", "analytics_audience_summary", "analytics_audience_mix", "analytics_range_summary"]) {
    assert.ok(timeouts.includes(`'${name}'`), name);
  }
  assert.match(timeouts, /statement_timeout = %L', r\.sig, '30s'/);
});
test("tabs that draw the Estimated value tile read bag adds and checkout starts in full (single-day raw path)", () => {
  for (const tab of ["audience", "discovery", "catalog", "health", "commerce"]) {
    assert.ok(TAB_DETAIL_TYPES[tab].includes("add_to_cart"), `${tab} add_to_cart`);
    assert.ok(TAB_DETAIL_TYPES[tab].includes("cart_checkout_click"), `${tab} cart_checkout_click`);
  }
});
test("Audience reads the SQL roll-up for single-day ranges too, so Yesterday and Today are not cut off by the raw 90-day read", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /const audienceRange = needsAudience && rangeInfo\.hourly \? \{ \.\.\.rangeInfo, hourly: false \} : rangeInfo;/);
  assert.match(page, /loadRangeRollup\(\{ \.\.\.audienceRange, startMs: audienceRange\.compare\.startMs/);
  assert.match(page, /unit=\{rangeInfo\.hourly && !audienceLoad \? "hour" : "day"\}/);
});