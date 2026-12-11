// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the Growth page reads three bounded database functions, not the recomputed daily views", () => {
  const lib = read("lib/analytics-growth.ts");
  assert.match(lib, /rpc\/\$\{name\}/);
  for (const fn of ["analytics_growth_searches", "analytics_growth_campaigns", "analytics_growth_positions"]) assert.match(lib, new RegExp(fn));
  assert.doesNotMatch(lib, /supabaseRestAll/);
  assert.doesNotMatch(lib, /analytics_(position|search|campaign)_daily\?/);
});

test("the page passes an exclusive end day (today included) and no longer filters rows by day", () => {
  const page = read("app/admin/analytics/growth/page.tsx");
  assert.match(page, /getPositionDaily\(startDay, untilDay\)/);
  assert.doesNotMatch(page, /within\(/);
});

test("the migration uses custom plans per call and the UTM index, and grants only the service role", () => {
  const sql = read("supabase/migrations/20261211_growth_range_functions.sql");
  assert.equal((sql.match(/language plpgsql/g) || []).length, 3);
  assert.equal((sql.match(/plan_cache_mode = force_custom_plan/g) || []).length, 3);
  assert.match(sql, /create index concurrently if not exists site_events_utm_created_idx/);
  assert.match(sql, /grant execute on function public\.analytics_growth_positions\(date, date\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
});

test("every function orders totally, so the cut-off rows are the same on every call", () => {
  const sql = read("supabase/migrations/20261211_growth_range_functions.sql");
  assert.match(sql, /order by 3 desc, 2 asc, 1 asc\r?\n  limit 40/);
  assert.match(sql, /order by 2 desc, 1 asc\r?\n  limit 1000/);
  assert.match(sql, /order by 8 desc, 6 desc, 1 asc, 2 asc, 3 asc, 4 asc\r?\n  limit 30/);
});
