// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mapSales, EMPTY_SALES } from "../lib/sales.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapSales maps topBrands and tolerates its absence", () => {
  const out = mapSales({ orders: 4, topBrands: [{ brand: "brand-a", units: "5", orders: 3, revenue: "350.00" }, { units: 1 }] });
  assert.deepEqual(out.topBrands[0], { brand: "brand-a", units: 5, orders: 3, revenue: 350 });
  assert.equal(out.topBrands[1].brand, "");
  assert.deepEqual(mapSales({ orders: 1 }).topBrands, []);
  assert.deepEqual(EMPTY_SALES.topBrands, []);
});

test("the brand migration only replaces sales_summary: keeps test exclusion, service-role grants, no table changes", () => {
  const sql = read("supabase/migrations/20261224_sales_summary_brands.sql");
  assert.match(sql, /create or replace function public\.sales_summary\(/);
  assert.match(sql, /brands as \(/);
  assert.match(sql, /'topBrands'/);
  assert.match(sql, /\(p_include_test or not o\.is_test\)/, "test orders stay excluded by default");
  assert.match(sql, /grant execute on function public\.sales_summary\(text, date, date, boolean\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
  assert.doesNotMatch(sql, /\b(create table|alter table|drop table|delete from|insert into|truncate)\b/i);
});

test("the Sales page shows brand performance with an empty state", () => {
  const page = read("app/admin/analytics/sales/page.tsx");
  assert.match(page, /<h2>Brand performance<\/h2>/);
  assert.match(page, /data\.topBrands\.length/);
  assert.match(page, /Top brands by sales appear here once orders exist/);
});

test("staging fixtures are outside migrations, refuse any other database, and keep live-looking rows opt-in", () => {
  const file = "supabase/staging-fixtures/staging_sales_fixtures.sql";
  assert.ok(existsSync(new URL(`../${file}`, import.meta.url)));
  assert.ok(!readdirSync(new URL("../supabase/migrations/", import.meta.url)).some((name) => /fixture/i.test(name)), "no fixture lives in migrations");
  const sql = read(file);
  assert.match(sql, /current_database\(\) <> 'street_staging'/);
  assert.match(sql, /raise exception 'staging_sales_fixtures\.sql only runs against street_staging/);
  assert.match(sql, /coalesce\(current_setting\('stgfx\.live', true\), 'off'\) <> 'on'/);
  // Every inserted order carries a STGFX external id, so removal by prefix is complete, and nothing touches other tables.
  const ids = [...sql.matchAll(/'(STGFX-[A-Z0-9]+)'/g)].map((match) => match[1]);
  assert.ok(ids.length >= 8);
  assert.doesNotMatch(sql, /\b(drop|truncate|alter)\b\s/i);
  assert.doesNotMatch(sql, /@[a-z0-9.-]+\.[a-z]{2,}/i, "no email addresses in fixtures");
  // The only test-flagged order is the always-loaded one.
  assert.equal((sql.match(/, 'stgfx-[a-z-]+', true\)/g) ?? []).length, 1);
  assert.ok((sql.match(/, 'stgfx-[a-z-]+', false\)/g) ?? []).length >= 7, "live-looking orders are is_test = false");
});

test("fixture expectations in the header match a hand computation", () => {
  // Paid orders in 2026-12-06..12-12 (Eastern): 002, 003, 004, 005. Cancelled 006, pending 007, 001 is earlier, T01 is a test order.
  const gross = 160 + 100 + 70 + 100;
  const discounts = 10;
  const returns = 40;
  assert.equal(gross, 430);
  assert.equal(gross - discounts - returns, 380);
  assert.equal((gross - discounts) / 4, 105);
  assert.equal(gross - discounts + (8 + 8 + 5 + 8) + (12 + 6 + 4 + 6) - returns, 437);
  const sql = read("supabase/staging-fixtures/staging_sales_fixtures.sql");
  for (const text of ["orders 4, grossSales 430.00", "netSales 380.00", "totalSales 437.00", "averageOrderValue 105.00", "brand-a 350.00", "brand-b 70.00"]) assert.ok(sql.includes(text), text);
});
