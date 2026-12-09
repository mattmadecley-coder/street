// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mapWithLimit } from "../lib/map-with-limit.ts";

test("D5: mapWithLimit never runs more than the limit at once and keeps result order", async () => {
  let active = 0;
  let peak = 0;
  const items = Array.from({ length: 40 }, (_, i) => i);
  const out = await mapWithLimit(items, 8, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, (n % 5) + 1));
    active -= 1;
    return n * 2;
  });
  assert.deepEqual(out, items.map((n) => n * 2));
  assert.ok(peak <= 8, `peak ${peak}`);
  assert.ok(peak > 1, "it still runs in parallel");
});

test("D5: mapWithLimit handles empty input and bad limits", async () => {
  assert.deepEqual(await mapWithLimit([], 8, async (n) => n), []);
  assert.deepEqual(await mapWithLimit([1, 2, 3], 0, async (n) => n + 1), [2, 3, 4]);
});

test("D5: mapWithLimit surfaces a failing worker", async () => {
  await assert.rejects(mapWithLimit([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error("boom"); return n; }), /boom/);
});

test("D5: source guard: flagged page is bounded, lists its columns and reports failed reads", () => {
  const page = readFileSync(new URL("../app/admin/analytics/flagged/page.tsx", import.meta.url), "utf8");
  assert.ok(!page.includes("select=*"));
  assert.ok(!/Promise\.all\(flags\.map/.test(page), "no unbounded fan-out over flagged visitors");
  assert.ok(page.includes("mapWithLimit(flags, DETAIL_CONCURRENCY"));
  assert.ok(page.includes("detailFailures > 0"));
});