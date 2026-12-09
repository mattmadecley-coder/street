// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chunkIds, largeRemovalMessage, planRemovals, LARGE_REMOVAL_ERROR_PREFIX } from "../lib/catalog-sync-plan.ts";

const rows = (n: number, active = true) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, is_active: active }));

test("a normal feed removes only what it dropped", () => {
  const existing = rows(100);
  const seen = new Set(existing.slice(0, 96).map((row) => row.id));
  const plan = planRemovals(existing, seen);
  assert.deepEqual(plan.removeIds, ["p96", "p97", "p98", "p99"]);
  assert.equal(plan.activeBefore, 100);
  assert.equal(plan.needsApproval, false);
});

test("an unchanged feed removes nothing", () => {
  const existing = rows(50);
  const plan = planRemovals(existing, new Set(existing.map((row) => row.id)));
  assert.deepEqual(plan.removeIds, []);
  assert.equal(plan.needsApproval, false);
});

test("a partial feed (20 of 500) is refused, not applied", () => {
  const existing = rows(500);
  const plan = planRemovals(existing, new Set(existing.slice(0, 20).map((row) => row.id)));
  assert.equal(plan.removeIds.length, 480);
  assert.equal(plan.needsApproval, true);
  const message = largeRemovalMessage(plan, 20);
  assert.ok(message.startsWith(LARGE_REMOVAL_ERROR_PREFIX));
  assert.match(message, /480 of 500 live products \(96%\)/);
  assert.match(message, /Nothing was changed/);
});

test("thresholds: more than 10 AND more than 30 percent", () => {
  // 10 removed of 20 (50%): not more than 10 -> allowed.
  assert.equal(planRemovals(rows(20), new Set(rows(20).slice(0, 10).map((r) => r.id))).needsApproval, false);
  // 11 removed of 20 (55%): over both -> refused.
  assert.equal(planRemovals(rows(20), new Set(rows(20).slice(0, 9).map((r) => r.id))).needsApproval, true);
  // 11 removed of 100 (11%): over the count, under the share -> allowed.
  assert.equal(planRemovals(rows(100), new Set(rows(100).slice(0, 89).map((r) => r.id))).needsApproval, false);
  // 30 removed of 100 (exactly 30%): not more than 30% -> allowed; 31 -> refused.
  assert.equal(planRemovals(rows(100), new Set(rows(100).slice(0, 70).map((r) => r.id))).needsApproval, false);
  assert.equal(planRemovals(rows(100), new Set(rows(100).slice(0, 69).map((r) => r.id))).needsApproval, true);
});

test("inactive rows on file are neither counted nor removed again", () => {
  const existing = [...rows(10), ...Array.from({ length: 40 }, (_, i) => ({ id: `old${i}`, is_active: false }))];
  const plan = planRemovals(existing, new Set());
  assert.equal(plan.activeBefore, 10);
  assert.equal(plan.removeIds.length, 10);
  assert.equal(plan.needsApproval, false); // 10 is not more than 10
});

test("a brand with nothing on file and a new feed has nothing to remove", () => {
  const plan = planRemovals([], new Set());
  assert.deepEqual(plan.removeIds, []);
  assert.equal(plan.activeBefore, 0);
  assert.equal(plan.needsApproval, false);
});

test("chunkIds keeps every id exactly once in chunks of at most 100", () => {
  const ids = Array.from({ length: 250 }, (_, i) => i);
  const chunks = chunkIds(ids);
  assert.deepEqual(chunks.map((c) => c.length), [100, 100, 50]);
  assert.deepEqual(chunks.flat(), ids);
  assert.deepEqual(chunkIds([]), []);
});

test("syncSingleBrand no longer deactivates the whole brand first, and deactivates last", () => {
  const source = readFileSync(new URL("../lib/catalog-store.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf("export async function syncSingleBrand");
  const end = source.indexOf("export async function classifyPendingProducts");
  const body = source.slice(start, end);
  // The old blanket statement is gone.
  assert.equal(body.includes("products?brand_id=eq.${brandRow.id}`, { method: \"PATCH\", body: { is_active: false }"), false);
  // The guard runs before the first product write; the removal runs after the last image/variant write and before the run is marked successful.
  const guard = body.indexOf("planRemovals(existingRows, seenIds)");
  const firstWrite = body.indexOf("products?id=in.(");
  const upsert = body.indexOf("products?on_conflict=brand_id,external_id");
  const variantsWrite = body.indexOf('supabaseRest("product_variants", { method: "POST"');
  const removal = body.indexOf("removalPlan.removeIds.length)");
  const success = body.indexOf('status: "success"');
  assert.ok(guard > 0 && guard < firstWrite && guard < upsert, "guard before any product write");
  assert.ok(removal > variantsWrite && removal < success, "removal after the writes, before success");
  // Large removals need an explicit approval.
  assert.match(body, /removalPlan\.needsApproval && !options\?\.approveLargeRemoval/);
});

test("the QStash and cron paths never pass the approval flag", () => {
  for (const file of ["../app/api/qstash/sync-brand/route.ts", "../lib/catalog-store.ts"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(/approveLargeRemoval:\s*true/.test(text), false, file);
  }
});
