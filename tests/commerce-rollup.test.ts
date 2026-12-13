// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapCommerce } from "../lib/analytics-range-map.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapCommerce maps the SQL JSON onto the Bag & checkout tiles and tables", () => {
  const out = mapCommerce({
    bagAdds: "220", bagAddSessions: 149, blocked: 61, checkoutClicks: 69, checkoutSessions: 52, checkoutShoppers: 52,
    checkoutIntentValue: "6142.09", addByBrand: [["revicedenim", 15], ["x", "3"]], checkoutByBrand: [["trendtvision", 13]], outboundByBrand: [["denim-tears", 38]],
  });
  assert.equal(out.bagAdds, 220);
  assert.equal(out.checkoutIntentValue, 6142.09);
  assert.deepEqual(out.addByBrand, [["revicedenim", 15], ["x", 3]]);
  assert.deepEqual(mapCommerce(null).checkoutByBrand, []);
  assert.equal(mapCommerce(undefined).bagAdds, 0);
});

test("Cart & checkout reads the SQL summary and keeps the raw path only as the fallback", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /commerce: needsCommerce/);
  assert.match(page, /const commerce = audienceLoad\?\.commerce \?\? null;/);
  assert.match(page, /value=\{commerce \? commerce\.bagAdds : addToCartEvents\.length\}/);
  assert.match(page, /<Metric label="Started checkout" value=\{checkoutStarts \? checkoutStarts\.events : 0\}/);
  const loader = read("lib/analytics-range.ts");
  assert.match(loader, /rpc\/analytics_commerce_summary/);
});

test("analytics_commerce_summary is service-role only, bounded and excludes flagged visitors", () => {
  const sql = read("supabase/migrations/20261216_commerce_summary.sql");
  assert.match(sql, /set statement_timeout = '30s'/);
  assert.match(sql, /analytics_human_visitors\(p_tz, p_from, p_to, p_extra\)/);
  assert.match(sql, /e\.excluded is false/);
  assert.match(sql, /c\.excluded is false/);
  assert.match(sql, /grant execute on function public\.analytics_commerce_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)/);
  // Pre-sale intent only: real orders stay in sales_summary.
  assert.doesNotMatch(sql, /\borders\b\s+(where|join)/i);
});