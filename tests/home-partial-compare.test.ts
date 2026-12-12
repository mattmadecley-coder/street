// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { __reset, __rpc, __table } from "@/lib/supabase-rest";
import { loadRangeRollup } from "@/lib/analytics-range";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const NOW = Date.parse("2026-12-11T17:00:00Z");

function seed(captured) {
  __reset();
  const event = (visitor, at) => ({ event_type: "page_view", anonymous_user_id: visitor, session_id: `s-${visitor}`, path: "/", excluded: false, created_at: at, metadata: {} });
  __table("site_events", [
    event("early", "2026-12-01T10:00:00Z"),
    event("in-window", "2026-12-10T10:00:00Z"),
    event("after-cut", "2026-12-10T22:00:00Z"),
  ]);
  __table("outbound_clicks", []);
  __table("analytics_daily", [
    { tz: "America/New_York", day: "2026-12-08", rollup_version: 2 },
    { tz: "America/New_York", day: "2026-12-09", rollup_version: 2 },
  ]);
  __rpc("analytics_range_summary", (body) => { captured.push(body); return { trend: [], top: [] }; });
}

test("a comparison window cut part-way through its last day reads only that day live, bounded by the cut", async () => {
  const captured = [];
  seed(captured);
  // 2026-12-08 .. 2026-12-10, ending 15 hours into 12-10 (Eastern midnight is 05:00Z).
  const range = {
    startMs: Date.parse("2026-12-08T05:00:00Z"), endMs: Date.parse("2026-12-10T20:00:00Z"),
    startDateInput: "2026-12-08", endDateInput: "2026-12-10", timeZone: "America/New_York", hourly: false, compare: null,
  };
  const out = await loadRangeRollup(range, NOW);
  assert.ok(out, "the roll-up answers instead of handing the page to the raw path");
  assert.equal(captured.length, 1);
  assert.equal(captured[0].p_from, "2026-12-08");
  assert.equal(captured[0].p_to, "2026-12-09", "stored rows stop at the day before the partial day");
  const visitors = captured[0].p_extra.map((row) => row.visitor_id).sort();
  assert.deepEqual(visitors, ["in-window"], "events after the cut or before the day started are not counted");
  assert.ok(captured[0].p_extra.every((row) => row.day === "2026-12-10"));
});

test("a completed past range still uses stored days only (no live read)", async () => {
  const captured = [];
  seed(captured);
  const range = {
    startMs: Date.parse("2026-12-08T05:00:00Z"), endMs: Date.parse("2026-12-10T05:00:00Z"),
    startDateInput: "2026-12-08", endDateInput: "2026-12-09", timeZone: "America/New_York", hourly: false, compare: null,
  };
  const out = await loadRangeRollup(range, NOW);
  assert.ok(out);
  assert.equal(captured[0].p_to, "2026-12-09");
  assert.deepEqual(captured[0].p_extra, []);
});

test("Home and Compare no longer send an in-progress range with a comparison to the raw path", () => {
  const snapshot = read("lib/analytics-snapshot.ts");
  assert.doesNotMatch(snapshot, /range\.compare && range\.inProgress\) return null/);
  assert.match(snapshot, /Boolean\(compare\?\.todayTruncated\)/);
  const analytics = read("lib/analytics.ts");
  assert.match(analytics, /getAnalyticsRowsLight = cache\(async \(sinceIso: string, untilIso\?: string\)/);
});
