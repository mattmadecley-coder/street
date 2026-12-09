// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSharedResult } from "../lib/shared-result.ts";

// Audit B3: Home, the bell and the alerts page share one computed result.
function clockAndCounter() {
  let nowMs = 1_000_000;
  let calls = 0;
  let fail = false;
  const shared = createSharedResult(120_000, async () => {
    calls += 1;
    if (fail) throw new Error("db down");
    return { n: calls };
  }, () => nowMs);
  return { shared, advance: (ms) => { nowMs += ms; }, calls: () => calls, setFail: (v) => { fail = v; } };
}

test("two readers within the window get the same result from one computation", async () => {
  const c = clockAndCounter();
  const home = await c.shared.get();
  const bell = await c.shared.get();
  assert.equal(c.calls(), 1);
  assert.deepEqual(home.value, bell.value);
  assert.equal(bell.stale, false);
});

test("an old result is recomputed", async () => {
  const c = clockAndCounter();
  await c.shared.get();
  c.advance(121_000);
  const next = await c.shared.get();
  assert.equal(c.calls(), 2);
  assert.equal(next.value.n, 2);
});

test("a failed refresh returns the last good result flagged stale, never an empty value", async () => {
  const c = clockAndCounter();
  const first = await c.shared.get();
  c.advance(130_000);
  c.setFail(true);
  const later = await c.shared.get();
  assert.equal(later.stale, true);
  assert.deepEqual(later.value, first.value);
  assert.equal(later.asOfMs, first.asOfMs, "reports the age of what it is showing");
});

test("with nothing good to fall back on, the error is raised (callers show 'unable to load')", async () => {
  const c = clockAndCounter();
  c.setFail(true);
  await assert.rejects(() => c.shared.get(), /db down/);
});

test("refresh always computes and updates what the others see; reset forces a recompute", async () => {
  const c = clockAndCounter();
  await c.shared.get();
  const fresh = await c.shared.refresh();
  assert.equal(c.calls(), 2);
  assert.equal((await c.shared.get()).value.n, fresh.n);
  assert.equal(c.calls(), 2);
  c.shared.reset();
  await c.shared.get();
  assert.equal(c.calls(), 3);
});

test("Home, the bell and the alerts page all go through the shared alert result", () => {
  const home = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const alerts = readFileSync(new URL("../lib/admin-alerts.ts", import.meta.url), "utf8");
  assert.match(home, /getAlertViewShared/);
  assert.doesNotMatch(home, /loadAlertView\(\)/);
  assert.match(alerts, /getAdminAlertSummary[\s\S]*getAlertViewShared/);
  assert.match(alerts, /shared\.reset\(\)/);
});
