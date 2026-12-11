// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync("supabase/migrations/20261218_analytics_event_slim.sql", "utf8").replace(/\r\n/g, "\n");

function fn(name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const end = sql.indexOf("\n$$;", sql.indexOf("as $$", start));
  return sql.slice(start, end);
}

test("roll-up tables are service-role read only and hold no metadata blobs", () => {
  assert.match(sql, /create table if not exists public\.analytics_event_slim \(/);
  const table = sql.slice(sql.indexOf("create table if not exists public.analytics_event_slim ("), sql.indexOf("create index if not exists analytics_event_slim_created_idx"));
  assert.doesNotMatch(table, /metadata/);
  assert.match(sql, /alter table public\.analytics_event_slim enable row level security/);
  assert.match(sql, /revoke all on table public\.analytics_rollup_state, public\.analytics_event_slim, public\.analytics_component_hour\s+from public, anon, authenticated, service_role/);
  assert.match(sql, /grant select on public\.analytics_rollup_state, public\.analytics_event_slim, public\.analytics_component_hour to service_role/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated|public)\b/);
});

test("the feed reads the roll-up before the watermark and live events after it, and degrades to live with no watermark", () => {
  const view = sql.slice(sql.indexOf("create or replace view public.analytics_event_feed"), sql.indexOf("revoke all on public.analytics_event_slim_src"));
  assert.match(view, /s\.created_at < coalesce\(\(select watermark from public\.analytics_rollup_state where name = 'events'\), '-infinity'::timestamptz\)/);
  assert.match(view, /r\.created_at >= coalesce\(\(select watermark from public\.analytics_rollup_state where name = 'events'\), '-infinity'::timestamptz\)/);
  assert.match(sql, /analytics_event_feed with \(security_invoker = true\)/);
});

test("refresh is idempotent, bounded, locked and re-derives a trailing window", () => {
  const body = fn("analytics_slim_refresh");
  assert.match(body, /pg_try_advisory_xact_lock/);
  assert.match(body, /v_old - interval '15 minutes'/);
  assert.match(body, /v_cold - interval '2 hours'/);
  assert.match(body, /delete from public\.analytics_event_slim where created_at >= v_from/);
  assert.match(body, /delete from public\.analytics_component_hour where hour >= v_cfrom/);
  assert.match(body, /v_old \+ p_max_span/);
  assert.match(sql, /revoke all on function public\.analytics_slim_refresh\(interval\) from public, anon, authenticated, service_role/);
  assert.match(sql, /cron\.schedule\('street-analytics-slim-refresh', '\*\/5 \* \* \* \*'/);
});

test("excluded changes flow into the roll-up", () => {
  const body = fn("analytics_slim_excluded_sync");
  assert.match(body, /update public\.analytics_event_slim set excluded = new\.excluded where id = new\.id/);
  assert.match(sql, /after update of excluded on public\.site_events[\s\S]*when \(old\.excluded is distinct from new\.excluded\)/);
});

test("all five functions read the feed, keep their filters and no longer touch site_events directly", () => {
  for (const name of ["analytics_overview_funnel", "analytics_audience_mix", "analytics_commerce_summary", "analytics_discovery_summary", "analytics_catalog_summary"]) {
    const body = fn(name);
    assert.match(body, /public\.analytics_event_feed e/, `${name} reads the feed`);
    assert.doesNotMatch(body, /from public\.site_events/, `${name} no longer scans site_events`);
    assert.match(body, /analytics_human_visitors\(p_tz, p_from, p_to, p_extra\)/, `${name} keeps the human filter`);
    assert.doesNotMatch(body, /statement_timeout/, `${name} does not rely on the ineffective function-level timeout`);
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to service_role`));
  }
  // Funnel keeps counting excluded rows exactly as before; the others keep excluding them.
  assert.doesNotMatch(fn("analytics_overview_funnel").split("ev_raw")[1].split("ev as")[0], /excluded/);
  for (const name of ["analytics_commerce_summary", "analytics_discovery_summary", "analytics_catalog_summary"]) {
    assert.match(fn(name), /e\.excluded is false/, `${name} excludes flagged events`);
  }
  assert.match(fn("analytics_audience_mix"), /not e\.excluded/);
  assert.match(fn("analytics_discovery_summary"), /analytics_component_other\(p_start, p_end\)/);
  assert.match(fn("analytics_discovery_summary"), /limit 30/);
});

test("component counts cover whole hours from the roll-up and the edges and tail live", () => {
  const body = fn("analytics_component_other");
  assert.match(body, /from public\.analytics_component_hour h, b/);
  assert.match(body, /e\.created_at >= p_start and e\.created_at < \(select eff_lo from b\)/);
  assert.match(body, /e\.created_at >= \(select eff_hi from b\) and e\.created_at < p_end/);
  assert.match(body, /'-infinity'::timestamptz/);
});

test("status function reports freshness and size without writing", () => {
  const body = fn("analytics_slim_status");
  assert.match(body, /lagMinutes/);
  assert.match(sql, /grant execute on function public\.analytics_slim_status\(\) to service_role/);
});
