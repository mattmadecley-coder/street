// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../lib/analytics-growth.ts", import.meta.url), "utf8");

function typeKeys(name) {
  const body = source.match(new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n\\};`))[1];
  return [...body.matchAll(/^\s*([a-z_]+):/gm)].map((m) => m[1]);
}
function selected(table) {
  return source.match(new RegExp(`${table}\\?select=([a-z_,]+)&`))[1].split(",");
}

for (const [table, type] of [["analytics_search_daily", "SearchDailyRow"], ["analytics_campaign_daily", "CampaignDailyRow"], ["analytics_position_daily", "PositionDailyRow"]]) {
  test(`D5: ${table} selects exactly the columns of ${type} (no select=*)`, () => {
    assert.deepEqual(selected(table).sort(), typeKeys(type).sort());
  });
}

test("D5: no wildcard select remains in analytics-growth", () => {
  assert.ok(!source.includes("select=*"));
});