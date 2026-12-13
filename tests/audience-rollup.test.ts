// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapAudience, sourceLabelFromParts } from "../lib/analytics-range-map.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const skeleton = [
  { key: "2026-12-01", label: "Dec 1", newVisitors: 0, returningVisitors: 0 },
  { key: "2026-12-02", label: "Dec 2", newVisitors: 0, returningVisitors: 0 },
  { key: "2026-12-03", label: "Dec 3", newVisitors: 0, returningVisitors: 0 },
];

test("source labels match the Overview: source and campaign, referrer host, or direct", () => {
  assert.equal(sourceLabelFromParts("ig", "spring", null), "ig · spring");
  assert.equal(sourceLabelFromParts("chatgpt.com", null, "google.com"), "chatgpt.com");
  assert.equal(sourceLabelFromParts(null, null, "google.com"), "google.com");
  assert.equal(sourceLabelFromParts(null, null, null), "Direct / unknown");
});

test("mapAudience fills the daily skeleton, keeps zero days, and splits new from returning", () => {
  const out = mapAudience(
    {
      total: 10, returning: 4, day1: 3, day7: 2, day30: 1,
      cohorts: [{ day: "2026-12-02", visitors: 5, returned: 2 }],
      rangeNew: 7, rangeReturning: 3,
      points: [{ day: "2026-12-01", new: 4, total: 6 }, { day: "2026-12-03", new: 1, total: 1 }],
    },
    { sources: [], devices: [] },
    skeleton,
  );
  assert.deepEqual(out.returning.points.map((p) => [p.key, p.newVisitors, p.returningVisitors]), [["2026-12-01", 4, 2], ["2026-12-02", 0, 0], ["2026-12-03", 1, 0]]);
  assert.equal(out.returning.rangeNew + out.returning.rangeReturning, 10);
  assert.deepEqual(out.retention, { total: 10, returning: 4, day1: 3, day7: 2, day30: 1, cohorts: [["2026-12-02", { visitors: 5, returned: 2 }]] });
});

test("mapAudience merges source tuples that share a label and sorts by count; devices keep their order", () => {
  const out = mapAudience(
    { total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] },
    {
      sources: [
        { s: null, c: null, h: "google.com", n: 10 },
        { s: null, c: null, h: null, n: 4 },
        { s: null, c: null, h: "google.com", n: 3 },
        { s: "ig", c: null, h: "l.instagram.com", n: 6 },
        { s: "", c: "", h: null, n: 2 },
      ],
      devices: [{ d: "mobile", n: 9 }, { d: null, n: 1 }],
    },
    skeleton,
  );
  assert.deepEqual(out.sources, [["google.com", 13], ["Direct / unknown", 6], ["ig", 6]]);
  assert.deepEqual(out.devices, [["mobile", 9], ["unknown", 1]]);
});

test("the Audience tab reads the roll-up, skips the raw 90-day read, and no longer shows mojibake", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /loadAudienceRollup\(audienceRange, now, \{ discovery: needsDiscovery, commerce: needsCommerce, catalog: needsCatalog, health: needsHealth \}\)/);
  assert.match(page, /rollupOnly \|\| audienceLoad \? Promise\.resolve/);
  assert.match(page, /audienceLoad \? audienceLoad\.range\.estimatedValue/);
  assert.match(page, /audienceLoad \? audienceLoad\.audience\.retention/);
  assert.match(page, /audienceLoad \? audienceLoad\.audience\.returning/);
  assert.match(page, /audienceLoad \? audienceLoad\.audience\.sources/);
  assert.doesNotMatch(page, /Â·/);
  // Net sales leads when orders exist, and the shop numbers sit next to the visitor numbers.
  assert.match(page, /\{liveSales \? <StatTile emphasis="primary" label="Net sales"/);
  assert.match(page, /<StatTile label="Started checkout"/);
});

test("the audience loader falls back (null) for hourly ranges and uncovered history, and checks the 90-day window", () => {
  const lib = read("lib/analytics-range.ts");
  assert.match(lib, /export async function loadAudienceRollup/);
  assert.match(lib, /if \(!hasSupabaseCatalog\(\) \|\| range\.hourly\) return null;/);
  assert.match(lib, /completedDaysCovered\(tz, histFrom, lastStored, earliestDay\)/);
  for (const fn of ["analytics_range_summary", "analytics_audience_summary", "analytics_audience_mix"]) assert.match(lib, new RegExp(`rpc/${fn}`));
});

test("the migration classifies visitors once, bounds the sources query by date first, and grants only the service role", () => {
  const sql = read("supabase/migrations/20261211_audience_functions.sql");
  assert.match(sql, /create or replace function public\.analytics_human_visitors/);
  assert.match(sql, /create or replace function public\.analytics_audience_summary/);
  assert.match(sql, /create or replace function public\.analytics_audience_mix/);
  assert.match(sql, /plan_cache_mode = force_custom_plan/);
  assert.match(sql, /with views as materialized/);
  assert.match(sql, /event_type = 'page_view' and not e\.excluded/);
  assert.match(sql, /grant execute on function public\.analytics_audience_summary\(text, date, date, date, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
});
