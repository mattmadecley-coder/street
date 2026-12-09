// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bellDisplay } from "../lib/alert-bell.ts";

test("bell: nothing to attend to shows no badge", () => {
  assert.deepEqual(bellDisplay({ count: 0, critical: 0 }), { label: "Alerts: nothing needs attention", badge: null, unavailable: false });
});

test("bell: counts and criticals are shown", () => {
  assert.deepEqual(bellDisplay({ count: 3, critical: 1 }), { label: "Alerts: 3 need attention, 1 critical", badge: "3", unavailable: false });
  assert.equal(bellDisplay({ count: 2, critical: 0 }).label, "Alerts: 2 need attention");
});

test("bell: when the alerts could not be computed it says so and never looks like all clear", () => {
  const shown = bellDisplay({ count: 0, critical: 0, unavailable: true });
  assert.equal(shown.unavailable, true);
  assert.equal(shown.badge, "!");
  assert.match(shown.label, /could not be checked/);
  assert.notEqual(shown.label, "Alerts: nothing needs attention");
});

test("the AlertsBell component renders through bellDisplay", () => {
  const source = readFileSync(new URL("../components/admin/alerts-bell.tsx", import.meta.url), "utf8");
  assert.match(source, /bellDisplay\(await getAdminAlertSummary\(\)\)/);
});
