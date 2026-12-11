// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/20261219_analytics_jit_off.sql", import.meta.url), "utf8");

test("JIT is turned off per roll-up function, never globally", () => {
  assert.match(sql, /alter function %s set jit = off/);
  assert.doesNotMatch(sql, /alter (system|database|role)/i);
  assert.doesNotMatch(sql, /set statement_timeout/i);
});

test("every roll-up function the analytics tabs call is covered", () => {
  for (const name of [
    "analytics_discovery_summary", "analytics_catalog_summary", "analytics_commerce_summary",
    "analytics_overview_funnel", "analytics_audience_mix", "analytics_audience_summary",
    "analytics_range_summary", "analytics_human_visitors", "analytics_component_other",
  ]) {
    assert.ok(sql.includes(`'${name}'`), name);
  }
});

test("the migration does not change grants, so who can call the functions is unchanged", () => {
  assert.doesNotMatch(sql, /\bgrant\b|\brevoke\b/i);
});
