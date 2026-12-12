// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapFunnel } from "../lib/analytics-range-map.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapFunnel reads the SQL counts, tolerates strings, and never returns negatives or NaN", () => {
  const out = mapFunnel({ visitors: "748", productViewers: 505, bagAdders: 43, buyNow: 79, bagCheckout: 11, brandVisit: 4, otherOutbound: 0, shoppers: 86 });
  assert.deepEqual(out, { visitors: 748, productViewers: 505, bagAdders: 43, buyNow: 79, bagCheckout: 11, brandVisit: 4, otherOutbound: 0, shoppers: 86 });
  const empty = mapFunnel(null);
  assert.deepEqual(empty, { visitors: 0, productViewers: 0, bagAdders: 0, buyNow: 0, bagCheckout: 0, brandVisit: 0, otherOutbound: 0, shoppers: 0 });
  assert.equal(mapFunnel({ visitors: -3, bagAdders: "x" }).visitors, 0);
  assert.equal(mapFunnel({ visitors: -3, bagAdders: "x" }).bagAdders, 0);
});

test("the funnel function is date-bounded first, human-filtered second, and service-role only", () => {
  const sql = read("supabase/migrations/20261213_overview_funnel.sql");
  assert.match(sql, /ev_raw as materialized/);
  assert.match(sql, /e\.created_at >= p_start and e\.created_at < p_end/);
  assert.match(sql, /join h on h\.vid = r\.uid/);
  assert.match(sql, /grant execute on function public\.analytics_overview_funnel\([^)]*\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
});

test("Overview reads the roll-up for every non-hourly range and only falls back to raw events when it cannot", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /\(needsAudience \|\| needsOverview \|\| needsDiscovery \|\| needsCommerce \|\| needsCatalog \|\| needsHealth\) && !audienceRange\.hourly/);
  assert.match(page, /const rollupOnly = needsOverview && !audienceLoad/);
  assert.match(page, /let trend = audienceLoad \? audienceLoad\.range\.trend/);
  assert.match(page, /const sqlFunnel = audienceLoad \? audienceLoad\.funnel : null/);
  assert.match(page, /rollupOnly \|\| audienceLoad \? Promise\.resolve\(\{ events: \[\]/);
});

test("the range loader requests the funnel in the same parallel batch and maps it", () => {
  const src = read("lib/analytics-range.ts");
  assert.match(src, /rpc\/analytics_overview_funnel/);
  assert.match(src, /funnel: mapFunnel\(funnelRaw\)/);
});
