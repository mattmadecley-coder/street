// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkoutFunnel, EMPTY_SALES, mapSales, salesMode } from "../lib/sales.ts";
import { appEnvironment } from "../lib/environment.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("mapSales turns database numerics (numbers or strings) into numbers and tolerates missing data", () => {
  assert.deepEqual(mapSales(null), EMPTY_SALES);
  const out = mapSales({ orders: "3", grossSales: "230.00", netSales: 200, averageOrderValue: "73.33", trend: [{ day: "2026-12-05", orders: 1, gross: "100.00", discounts: "10.00", returns: 0, net: "90.00" }], topProducts: [{ key: "tee", title: "Tee", brand: "b1", units: "3", orders: 2, revenue: "170.00" }] });
  assert.equal(out.orders, 3);
  assert.equal(out.grossSales, 230);
  assert.equal(out.averageOrderValue, 73.33);
  assert.equal(out.trend[0].net, 90);
  assert.equal(out.topProducts[0].revenue, 170);
  assert.equal(out.returningCustomers, 0);
});

test("sales mode is live only when real orders exist; unreadable tables stay pre-sale", () => {
  assert.equal(salesMode(true), "live");
  assert.equal(salesMode(false), "presale");
  assert.equal(salesMode(null), "presale");
});

test("checkout funnel: unknown (null) completion and abandonment with no orders, never 0% or 100%", () => {
  const empty = checkoutFunnel({ sessions: 1000, bagAdds: 40, checkoutClicks: 25 }, 0);
  assert.equal(empty.conversionRate, 0);
  assert.equal(empty.checkoutCompletionRate, null);
  assert.equal(empty.checkoutAbandonmentRate, null);
  const noSessions = checkoutFunnel({ sessions: 0, bagAdds: 0, checkoutClicks: 0 }, 0);
  assert.equal(noSessions.conversionRate, null);
});

test("checkout funnel with orders: conversion, completion and abandonment add up and completion is capped at 100%", () => {
  const f = checkoutFunnel({ sessions: 1000, bagAdds: 40, checkoutClicks: 20 }, 5);
  assert.equal(f.conversionRate, 0.005);
  assert.equal(f.checkoutCompletionRate, 0.25);
  assert.equal(f.checkoutAbandonmentRate, 0.75);
  const over = checkoutFunnel({ sessions: 100, bagAdds: 5, checkoutClicks: 2 }, 9);
  assert.equal(over.checkoutCompletionRate, 1);
  assert.equal(over.checkoutAbandonmentRate, 0);
});

test("the environment label keeps staging and local visibly separate from production", () => {
  assert.equal(appEnvironment("https://streetdotcom.com"), "production");
  assert.equal(appEnvironment("https://www.streetdotcom.com"), "production");
  assert.equal(appEnvironment("https://staging.streetdotcom.com"), "staging");
  assert.equal(appEnvironment("http://localhost:3000"), "local");
  assert.equal(appEnvironment(undefined), "local");
});

test("Overview puts Net sales first and de-emphasizes Estimated value only when live sales exist", () => {
  const page = read("app/admin/analytics/page.tsx");
  assert.match(page, /const liveSales = await loadLiveSalesForRange\(rangeInfo\)/);
  assert.match(page, /\{liveSales \? <StatTile emphasis="primary" label="Net sales"/);
  assert.match(page, /<StatTile emphasis=\{liveSales \? "muted" : "primary"\} label=\{liveSales \? "Estimated value \(pre-sale\)" : "Estimated value"\}/);
});

test("the Sales page has a pre-sale and a live mode, a zero-order state, an environment banner, and a loading state", () => {
  const page = read("app/admin/analytics/sales/page.tsx");
  assert.match(page, /emphasis=\{mode === "live" \? "primary" : undefined\} label="Net sales"/);
  assert.match(page, /emphasis=\{mode === "live" \? "muted" : "primary"\} label=\{mode === "live" \? "Estimated value \(pre-sale estimate\)"/);
  assert.match(page, /No orders in this range/);
  assert.match(page, /environment !== "production"/);
  assert.match(page, /live === null/);
  assert.match(read("app/admin/analytics/sales/loading.tsx"), /AdminLoading/);
  assert.match(read("components/admin/analytics-nav.tsx"), /\/admin\/analytics\/sales/);
  assert.ok(existsSync(new URL("../app/admin/analytics/sales/loading.tsx", import.meta.url)));
});

test("the sales migration is service-role only, excludes test orders by default, and stores no raw email", () => {
  const sql = read("supabase/migrations/20261212_sales_foundation.sql");
  for (const table of ["orders", "order_items", "order_refunds"]) assert.match(sql, new RegExp(`create table if not exists public\\.${table}`));
  assert.match(sql, /unique \(source, external_id\)/);
  assert.match(sql, /p_include_test boolean default false/);
  assert.match(sql, /\(p_include_test or not o\.is_test\)/);
  assert.match(sql, /grant execute on function public\.sales_summary\(text, date, date, boolean\) to service_role/);
  assert.doesNotMatch(sql, /to (anon|authenticated|public)\b/);
  assert.doesNotMatch(sql, /\bemail\s+text/i);
});

test("new files contain no mojibake or replacement characters", () => {
  for (const path of ["lib/sales.ts", "lib/environment.ts", "app/admin/analytics/sales/page.tsx", "app/admin/analytics/page.tsx"]) {
    const text = read(path);
    assert.doesNotMatch(text, /Â|â\u0080|�/, path);
  }
});
