// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../lib/analytics-growth.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261211_growth_range_functions.sql", import.meta.url), "utf8");

function typeKeys(name) {
  const body = source.match(new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n\\};`))[1];
  return [...body.matchAll(/^\s*([a-z_]+):/gm)].map((m) => m[1]);
}
// The columns a database function returns: `returns table (a text, "b" integer, ...)`.
function returned(fn) {
  const list = migration.match(new RegExp(`function public\\.${fn}\\(p_from date, p_until date\\)\\s*returns table \\(([^)]*)\\)`))[1];
  return list.split(",").map((part) => part.trim().split(/\s+/)[0].replace(/"/g, ""));
}

for (const [fn, type] of [["analytics_growth_searches", "SearchDailyRow"], ["analytics_growth_campaigns", "CampaignDailyRow"], ["analytics_growth_positions", "PositionDailyRow"]]) {
  test(`D5: ${fn} returns exactly the columns of ${type}`, () => {
    assert.deepEqual(returned(fn).sort(), typeKeys(type).sort());
  });
}

test("D5: no wildcard select remains in analytics-growth", () => {
  assert.ok(!source.includes("select=*"));
});
