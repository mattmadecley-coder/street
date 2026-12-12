// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { __reset, __rpc, __table } from "@/lib/supabase-rest";
import { loadAudienceRollup } from "@/lib/analytics-range";
import { mapHealth } from "../lib/analytics-range-map.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapHealth maps counts and recent rows and tolerates missing data", () => {
  const out = mapHealth({
    techCount: "62264", perfCount: 6396, avgLoadMs: 950, slowCount: 725, rawEvents: 142759, qualifiedEvents: 120000, missingSession: 0,
    latestEvent: "2026-12-11T00:41:40+00:00",
    techRecent: [{ event_type: "broken_image", path: "/", source_component: "image", created_at: "2026-12-11T00:41:40Z" }, { path: "/x" }],
  });
  assert.equal(out.techCount, 62264);
  assert.equal(out.techRecent.length, 1);
  assert.equal(out.techRecent[0].event_type, "broken_image");
  assert.equal(out.avgLoadMs, 950);
  assert.equal(out.latestEvent, "2026-12-11T00:41:40+00:00");
  assert.deepEqual(mapHealth(null), { techCount: 0, techRecent: [], perfCount: 0, avgLoadMs: 0, slowCount: 0, rawEvents: 0, qualifiedEvents: 0, missingSession: 0, latestEvent: null });
});

test("Tracking health reads the SQL summary and keeps the raw read only as the fallback", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /needsCommerce \|\| needsCatalog \|\| needsHealth\) && !audienceRange\.hourly/);
  assert.match(page, /health: needsHealth/);
  assert.match(page, /const health = audienceLoad\?\.health \?\? null;/);
  assert.match(page, /const technicalEvents = health \? /);
  assert.match(page, /\(health \? health\.rawEvents : rawEvents\.length\)/);
  assert.match(page, /\(health \? health\.missingSession :/);
  assert.match(read("lib/analytics-range.ts"), /rpc\/analytics_health_summary/);
});

test("analytics_health_summary is service-role only, joins the likely-human set and excludes flagged events", () => {
  const sql = read("supabase/migrations/20261220_analytics_health_summary.sql");
  assert.match(sql, /set jit = off/);
  assert.match(sql, /analytics_human_visitors\(p_tz, p_from, p_to, p_extra\)/);
  assert.match(sql, /join h on h\.vid = e\.anonymous_user_id/);
  assert.doesNotMatch(sql, /in \(select vid from h\)/, "a hashed join is 4x faster than IN (subquery) here");
  assert.match(sql, /e\.excluded is false/);
  assert.match(sql, /limit 20/);
  assert.match(sql, /grant execute on function public\.analytics_health_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)/);
  assert.doesNotMatch(sql, /\bdelete from\b|\binsert into\b|\btruncate\b|\bdrop table\b/i);
});

const NOW = Date.parse("2026-12-11T17:00:00Z");
const range = (from, to) => ({
  startMs: Date.parse(`${from}T05:00:00Z`), endMs: Date.parse(`${to}T05:00:00Z`) + 86_400_000,
  startDateInput: from, endDateInput: to, timeZone: "America/New_York", hourly: false, compare: null,
});
function seed(health) {
  __reset();
  __table("site_events", [{ created_at: "2026-09-01T00:00:00Z" }]);
  const days = [];
  for (let d = Date.parse("2026-09-01"); d <= Date.parse("2026-12-10"); d += 86_400_000) days.push({ tz: "America/New_York", day: new Date(d).toISOString().slice(0, 10), rollup_version: 2 });
  __table("analytics_daily", days);
  __rpc("analytics_range_summary", () => ({ trend: [], top: [] }));
  __rpc("analytics_audience_summary", () => ({ total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] }));
  __rpc("analytics_audience_mix", () => ({ sources: [], devices: [] }));
  __rpc("analytics_overview_funnel", () => ({}));
  __rpc("analytics_health_summary", health);
}

test("a working analytics_health_summary is returned only when asked for", async () => {
  let called = 0;
  seed(() => { called += 1; return { techCount: 3, techRecent: [], perfCount: 2, avgLoadMs: 500, slowCount: 1, rawEvents: 10, qualifiedEvents: 8, missingSession: 0, latestEvent: null }; });
  const withHealth = await loadAudienceRollup(range("2026-11-11", "2026-12-09"), NOW, { health: true });
  assert.ok(withHealth);
  assert.equal(withHealth.health.techCount, 3);
  assert.equal(withHealth.health.avgLoadMs, 500);
  assert.equal(called, 1);
  const without = await loadAudienceRollup(range("2026-11-10", "2026-12-08"), NOW, {});
  assert.ok(without);
  assert.equal(without.health, undefined);
  assert.equal(called, 1, "other tabs must not call the health function");
});

test("a failing analytics_health_summary hands the page back to the raw read instead of showing zeros", async () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(" "));
  try {
    seed(() => { throw new Error("canceling statement due to statement timeout"); });
    assert.equal(await loadAudienceRollup(range("2026-11-12", "2026-12-10"), NOW, { health: true }), null);
    assert.ok(warnings.some((w) => /falling back to raw events/.test(w)), warnings.join("|"));
  } finally {
    console.warn = warn;
  }
});

test("analytics_health_hour keeps counts only and analytics_health_summary reads it with a short live tail", () => {
  const sql = read("supabase/migrations/20261221_analytics_health_hour.sql");
  assert.match(sql, /create table if not exists public\.analytics_health_hour/);
  assert.match(sql, /alter table public\.analytics_health_hour enable row level security/);
  assert.match(sql, /grant select on public\.analytics_health_hour to service_role/);
  assert.doesNotMatch(sql, /metadata\s+jsonb|path\s+text|query\s+text/i, "the roll-up table keeps counts only, no metadata or paths");
  assert.match(sql, /revoke all on function public\.analytics_health_refresh\(interval\) from public, anon, authenticated, service_role/);
  assert.match(sql, /e\.excluded is false/);
  assert.match(sql, /name = 'health'/);
  assert.match(sql, /date_trunc\('hour', now\(\) - interval '2 hours'\)/);
  assert.match(sql, /date_trunc\('hour', p_start\) = p_start and date_trunc\('hour', p_end\) = p_end/, "unaligned ranges read live instead of mixing hours");
  assert.match(sql, /analytics_human_visitors\(p_tz, p_from, p_to, p_extra\)/);
  assert.match(sql, /set jit = off/);
  assert.match(sql, /limit 20/);
  assert.match(sql, /grant execute on function public\.analytics_health_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated|public)\b/);
  assert.match(sql, /street-analytics-health-refresh/);
});

test("Tracking health alone skips the audience, retention and funnel queries so it cannot be slowed by them", async () => {
  const calls = [];
  seed(() => ({ techCount: 1, techRecent: [], perfCount: 1, avgLoadMs: 100, slowCount: 0, rawEvents: 5, qualifiedEvents: 4, missingSession: 0, latestEvent: null }));
  for (const name of ["analytics_audience_summary", "analytics_audience_mix", "analytics_overview_funnel"]) __rpc(name, () => { calls.push(name); return name === "analytics_audience_mix" ? { sources: [], devices: [] } : name === "analytics_overview_funnel" ? {} : { total: 0, returning: 0, day1: 0, day7: 0, day30: 0, cohorts: [], rangeNew: 0, rangeReturning: 0, points: [] }; });
  __rpc("analytics_discovery_summary", () => ({}));
  const lean = await loadAudienceRollup(range("2026-11-09", "2026-12-07"), NOW, { health: true });
  assert.ok(lean);
  assert.equal(lean.health.techCount, 1);
  assert.deepEqual(calls, [], "health-only must not run audience_summary, audience_mix or overview_funnel");
  assert.deepEqual(lean.audience.sources, []);
  const withDiscovery = await loadAudienceRollup(range("2026-11-08", "2026-12-06"), NOW, { health: true, discovery: true });
  assert.ok(withDiscovery);
  assert.deepEqual(calls.sort(), ["analytics_audience_mix", "analytics_audience_summary", "analytics_overview_funnel"], "other tabs keep the full set");
});

test("Tracking health treats an end of day ending at .999 as hour-aligned so the stored hours answer it", () => {
  const sql = read("supabase/migrations/20261222_analytics_health_summary_end.sql");
  assert.match(sql, /p_end \+ interval '1 millisecond'/, "the end is rounded up a millisecond before the alignment check");
  assert.match(sql, /date_trunc\('hour', pe\.e\) = pe\.e/);
  assert.match(sql, /e\.created_at < st\.pend/, "the live tail reads up to the rounded end");
  assert.match(sql, /set jit = off/);
  assert.match(sql, /grant execute on function public\.analytics_health_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated|public)\b/);
});

test("Tracking health uses the stored hours up to the last whole hour for a range that ends mid-hour (any range ending today)", () => {
  const sql = read("supabase/migrations/20261223_analytics_health_summary_partial_hour.sql");
  assert.match(sql, /least\(watermark, date_trunc\('hour', pe\.e\)\)/, "stored hours stop at the last whole hour before the end");
  assert.doesNotMatch(sql, /date_trunc\('hour', pe\.e\) = pe\.e/, "an unaligned end no longer disables the stored hours");
  assert.match(sql, /date_trunc\('hour', p_start\) = p_start/, "an unaligned start still reads live (the admin always starts at local midnight)");
  assert.match(sql, /p_end \+ interval '1 millisecond'/, "the 23:59:59.999 rounding from 20261222 is kept");
  assert.match(sql, /e\.created_at >= greatest\(p_start, st\.wm\) and e\.created_at < st\.pend/, "the partial last hour is read live up to the end");
  assert.match(sql, /set jit = off/);
  assert.match(sql, /grant execute on function public\.analytics_health_summary\(text, date, date, timestamptz, timestamptz, jsonb\) to service_role/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated|public)\b/);
});
