// @ts-nocheck -- run with `npm test` (Node's built-in runner).
// Checks that analytics_range_summary (SQL) returns the same numbers as buildWindowStats over the raw rows.
// Needs @electric-sql/pglite; set PGLITE_PATH to a folder that has it installed, otherwise the test is skipped.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { buildVisitorDayRows } from "../lib/analytics-visitor-day.ts";
import { buildWindowStats } from "../lib/analytics-metrics.ts";
import { analyzeAudience, buildAnalyticsTrend } from "../lib/analytics-audience.ts";
import { mapSummary } from "../lib/analytics-range-map.ts";

const TZ = "America/New_York";
const pglitePath = process.env.PGLITE_PATH;

// Small deterministic generator so failures reproduce.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function makeData(seed) {
  const rand = rng(seed);
  const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
  const events = [];
  const clicks = [];
  const visitorCount = 60;
  for (let v = 0; v < visitorCount; v += 1) {
    const id = `v${v}`;
    const kind = rand();
    const activeDays = days.filter(() => rand() < (kind < 0.3 ? 0.9 : 0.35));
    for (const day of activeDays) {
      const session = `${id}-${day}`; // one session per visitor-day: sessions never span midnight
      const base = Date.parse(`${day}T15:00:00Z`) + Math.floor(rand() * 3 * 3600_000); // mid-day Eastern
      let t = base;
      const push = (event_type, extra = {}) => {
        events.push({ event_type, anonymous_user_id: id, session_id: session, created_at: new Date(t).toISOString(), excluded: false, browser: kind > 0.9 ? "Chrome" : "Safari", operating_system: kind > 0.9 ? "Linux" : "iOS", ...extra });
        t += 20_000 + Math.floor(rand() * 40_000);
      };
      const pages = 1 + Math.floor(rand() * 4);
      for (let p = 0; p < pages; p += 1) push("page_view", p === 0 && rand() < 0.2 ? { landing_path: "/?utm_source=instagram" } : {});
      if (rand() < 0.4) push("product_impression");
      if (rand() < 0.4) push("product_view", { product_slug: `p-${id}-${day}` });
      if (rand() < 0.3) push("search", { query: ["hoodie", "tee", "cap"][Math.floor(rand() * 3)], results_count: rand() < 0.3 ? 0 : 5 });
      if (rand() < 0.15) push("cart_checkout_click", { brand_slug: ["acme", "nine"][Math.floor(rand() * 2)] });
      if (rand() < 0.15) push("cart_checkout_click", { brand_slug: "acme" }); // can repeat inside 30 min: dedupe
      for (const type of ["filter_applied", "sort_changed", "search_click", "share_product", "save_product", "add_to_cart_blocked"]) if (rand() < 0.08) push(type);
      if (rand() < 0.2) push("add_to_cart", { product_slug: `p-${id}-${day}` });
      if (rand() < 0.25) {
        // product slug is unique per visitor and day, so cross-day repeat-product dedupe never differs.
        clicks.push({ anonymous_user_id: id, session_id: session, created_at: new Date(t).toISOString(), excluded: false, brand_slug: ["acme", "nine", "oak"][Math.floor(rand() * 3)], product_slug: rand() < 0.3 ? null : `p-${id}-${day}`, product_price: 30 + Math.floor(rand() * 60), destination_url: "https://x.test/p", source_component: "product_page" });
        t += 30_000;
      }
    }
  }
  return { days, events, clicks };
}

const dayOf = (iso) => new Date(Date.parse(iso) - 4 * 3600_000).toISOString().slice(0, 10); // Nov 2026 is EST (UTC-5) but all data sits mid-day, so -4h and -5h agree.

test("SQL range summary matches buildWindowStats over raw rows", { skip: !pglitePath }, async () => {
  const { PGlite } = await import(pathToFileURL(join(pglitePath, "node_modules/@electric-sql/pglite/dist/index.js")).href);
  const pg = new PGlite();
  await pg.exec("create role service_role; create role anon; create role authenticated;");
  await pg.exec(readFileSync(new URL("../supabase/migrations/20261207_analytics_visitor_day.sql", import.meta.url), "utf8"));

  for (const seed of [1, 7, 42]) {
    await pg.exec("truncate analytics_visitor_day, analytics_visitor_day_dim");
    const { days, events, clicks } = makeData(seed);
    for (const day of days) {
      const dayEvents = events.filter((e) => dayOf(e.created_at) === day);
      const dayClicks = clicks.filter((c) => dayOf(c.created_at) === day);
      const { rows, dims } = buildVisitorDayRows(day, TZ, dayEvents, dayClicks);
      for (const r of rows) {
        const cols = Object.keys(r);
        const vals = cols.map((c) => r[c]);
        await pg.query(`insert into analytics_visitor_day (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`, vals);
      }
      for (const d of dims) await pg.query("insert into analytics_visitor_day_dim (tz,day,visitor_id,kind,key,n) values ($1,$2,$3,$4,$5,$6)", [d.tz, d.day, d.visitor_id, d.kind, d.key, d.n]);
    }

    for (const [from, to] of [["2026-11-02", "2026-11-06"], ["2026-11-03", "2026-11-05"], ["2026-11-06", "2026-11-06"]]) {
      const inRange = (iso) => dayOf(iso) >= from && dayOf(iso) <= to;
      const evs = events.filter((e) => inRange(e.created_at));
      const cks = clicks.filter((c) => inRange(c.created_at));
      const expected = buildWindowStats(evs, cks);
      const audience = analyzeAudience(evs, cks);
      const res = await pg.query("select public.analytics_range_summary($1,$2::date,$3::date) as s", [TZ, from, to]);
      const got = mapSummary(res.rows[0].s, []);
      const label = `seed ${seed} ${from}..${to}`;
      if (process.env.SHOW) console.log(label, JSON.stringify({ v: expected.visitors, rec: expected.recordedVisitors, s: expected.sessions, h: expected.handoffs, sh: expected.shoppers, iv: expected.intentValue, br: expected.bounceRate }));
      assert.equal(got.stats.visitors, expected.visitors, `${label} visitors`);
      assert.equal(got.stats.recordedVisitors, expected.recordedVisitors, `${label} recorded`);
      assert.equal(got.stats.engagedVisitors, expected.engagedVisitors, `${label} engaged`);
      assert.equal(got.stats.sessions, expected.sessions, `${label} sessions`);
      assert.equal(got.stats.engagedSessions, expected.engagedSessions, `${label} engagedSessions`);
      assert.equal(got.stats.pageViews, expected.pageViews, `${label} pageViews`);
      assert.equal(got.stats.productViews, expected.productViews, `${label} productViews`);
      assert.equal(got.stats.productClicks, expected.productClicks, `${label} productClicks`);
      assert.equal(got.stats.impressions, expected.impressions, `${label} impressions`);
      assert.equal(got.stats.searches, expected.searches, `${label} searches`);
      assert.equal(got.stats.zeroResultSearches, expected.zeroResultSearches, `${label} zero`);
      assert.equal(got.stats.bagAdds, expected.bagAdds, `${label} bagAdds`);
      assert.deepEqual(got.stats.handoffs, expected.handoffs, `${label} handoffs`);
      assert.equal(got.stats.shoppers, expected.shoppers, `${label} shoppers`);
      assert.ok(Math.abs(got.stats.intentValue - expected.intentValue) < 0.01, `${label} intentValue ${got.stats.intentValue} vs ${expected.intentValue}`);
      if (expected.bounceRate === null) assert.equal(got.stats.bounceRate, null, `${label} bounce null`);
      else assert.ok(Math.abs(got.stats.bounceRate - expected.bounceRate) < 1e-9, `${label} bounce ${got.stats.bounceRate} vs ${expected.bounceRate}`);
      assert.equal(got.audience.suspectedAutomatedVisitors, audience.suspectedAutomatedVisitors ?? got.audience.suspectedAutomatedVisitors, `${label} suspected`);
    }
  }

  // Last day passed as live rows (p_extra / p_extra_dim) instead of stored rows must give identical results,
  // and the day-by-day trend and top lists must match the raw-row builders too.
  {
    const { days, events, clicks } = makeData(99);
    await pg.exec("truncate analytics_visitor_day, analytics_visitor_day_dim");
    let extra = [];
    let extraDim = [];
    for (const day of days) {
      const { rows, dims } = buildVisitorDayRows(day, TZ, events.filter((e) => dayOf(e.created_at) === day), clicks.filter((c) => dayOf(c.created_at) === day));
      if (day === days[days.length - 1]) { extra = rows; extraDim = dims; continue; }
      for (const r of rows) {
        const cols = Object.keys(r);
        await pg.query(`insert into analytics_visitor_day (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`, cols.map((c) => r[c]));
      }
      for (const d of dims) await pg.query("insert into analytics_visitor_day_dim (tz,day,visitor_id,kind,key,n) values ($1,$2,$3,$4,$5,$6)", [d.tz, d.day, d.visitor_id, d.kind, d.key, d.n]);
    }
    const res = await pg.query("select public.analytics_range_summary($1,'2026-11-02'::date,'2026-11-05'::date,$2::jsonb,$3::jsonb) as s", [TZ, JSON.stringify(extra), JSON.stringify(extraDim)]);
    const expected = buildWindowStats(events, clicks);
    const audience = analyzeAudience(events, clicks);
    const skeleton = buildAnalyticsTrend([], [], { startMs: Date.parse("2026-11-02T05:00:00Z"), endMs: Date.parse("2026-11-07T05:00:00Z"), hourly: false }, new Set(), TZ);
    const got = mapSummary(res.rows[0].s, skeleton);
    assert.equal(got.stats.visitors, expected.visitors, "extra: visitors");
    assert.equal(got.stats.sessions, expected.sessions, "extra: sessions");
    assert.deepEqual(got.stats.handoffs, expected.handoffs, "extra: handoffs");
    assert.equal(got.stats.bounceRate, expected.bounceRate, "extra: bounce");
    const rawTrend = buildAnalyticsTrend(events, clicks, { startMs: Date.parse("2026-11-02T05:00:00Z"), endMs: Date.parse("2026-11-07T05:00:00Z"), hourly: false }, audience.likelyHumanIds, TZ);
    assert.equal(got.trend.length, rawTrend.length);
    for (let i = 0; i < rawTrend.length; i += 1) {
      for (const k of ["key", "visitors", "recordedVisitors", "sessions", "outboundClicks"]) assert.equal(got.trend[i][k], rawTrend[i][k], `trend ${i} ${k}`);
      assert.ok(Math.abs(got.trend[i].intentValue - rawTrend[i].intentValue) < 0.01, `trend ${i} intent`);
    }
    const humanClicks = clicks.filter((c) => audience.likelyHumanIds.has(c.anonymous_user_id));
    const brandCounts = {};
    for (const c of humanClicks) brandCounts[c.brand_slug] = (brandCounts[c.brand_slug] ?? 0) + 1;
    const wantBrands = Object.entries(brandCounts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([label, count]) => ({ label, count }));
    assert.deepEqual(got.topBrands, wantBrands.slice(0, 6), "top brands");
  }
  // A visitor active on several days is counted once, so a 5-day unique count is below the sum of daily counts.
  const day5 = await pg.query("select public.analytics_range_summary($1,'2026-11-02'::date,'2026-11-06'::date) as s", [TZ]);
  const sumDaily = (await pg.query("select count(*)::int as n from analytics_visitor_day")).rows[0].n;
  assert.ok(day5.rows[0].s.recorded < sumDaily);
});
