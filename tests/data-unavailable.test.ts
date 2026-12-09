// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { readSiteEvents, readOutboundClicks, getAnalyticsRows, getRecentSiteEvents } from "../lib/analytics.ts";
import { evaluateAlertRules } from "../lib/admin-alert-rules.ts";
import { buildWindowStats } from "../lib/analytics-metrics.ts";

// Audit D2: a database error must not look like "zero traffic" or "all clear".

const now = Date.parse("2026-12-09T12:00:00Z");
const empty = buildWindowStats([], []);
const base = { nowMs: now, latestEventAtMs: now - 60000, current: empty, previous: empty, technicalErrors: 0, brokenImages: 0, staleBrandNames: [] };

beforeEach(() => db.__reset());

test("a failed events read is reported as failed, not as an empty result", async () => {
  db.__table("outbound_clicks", []);
  db.__drop("site_events"); // the fake throws "Could not find the table" like a broken database
  const events = await readSiteEvents(100, "2026-12-01T00:00:00Z");
  assert.equal(events.failed, true);
  assert.deepEqual(events.rows, []);
  assert.deepEqual(await getRecentSiteEvents(100, "2026-12-01T00:00:00Z"), [], "old callers still get an array");
  const both = await getAnalyticsRows("2026-12-01T00:00:00Z");
  assert.equal(both.failed, true);
});

test("a healthy read, including a genuinely empty one, is not marked failed", async () => {
  db.__table("site_events", []);
  db.__table("outbound_clicks", []);
  assert.equal((await readSiteEvents(100)).failed, false);
  assert.equal((await readOutboundClicks(100)).failed, false);
  assert.equal((await getAnalyticsRows("2026-12-01T00:00:00Z")).failed, false);
});

test("alerts: unreadable inputs raise one 'could not load' warning and never an all-clear", () => {
  const alerts = evaluateAlertRules({ ...base, unavailable: ["errors"] });
  assert.deepEqual(alerts.map((a) => a.key), ["data-unavailable"]);
  assert.ok(!alerts.some((a) => a.key === "all-clear"));
});

test("alerts: an unreadable events probe does not fire 'analytics stopped' or a traffic drop", () => {
  const previous = { ...empty, sessions: 500 };
  const alerts = evaluateAlertRules({ ...base, latestEventAtMs: 0, previous, unavailable: ["events"] });
  assert.deepEqual(alerts.map((a) => a.key), ["data-unavailable"]);
  // the same inputs with a healthy read still fire both, so the rules themselves are unchanged
  const healthy = evaluateAlertRules({ ...base, latestEventAtMs: 0, previous });
  assert.ok(healthy.some((a) => a.key === "analytics-stopped"));
  assert.ok(healthy.some((a) => a.key === "traffic-drop"));
});

test("alerts: other rules still run when only one count is unavailable", () => {
  const alerts = evaluateAlertRules({ ...base, brokenImages: 9999, unavailable: ["errors"] });
  const keys = alerts.map((a) => a.key);
  assert.ok(keys.includes("broken-images"));
  assert.ok(keys.includes("data-unavailable"));
  assert.ok(!keys.includes("technical-errors"));
});

test("alerts: with nothing unavailable the output is identical to before", () => {
  assert.deepEqual(evaluateAlertRules(base).map((a) => a.key), ["all-clear"]);
  assert.deepEqual(evaluateAlertRules({ ...base, unavailable: [] }), evaluateAlertRules(base));
});
