// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { buildVisitorDayRows } from "../lib/analytics-visitor-day.ts";

const TZ = "America/New_York";
const ev = (type, iso, extra = {}) => ({ event_type: type, anonymous_user_id: "v1", session_id: "s1", created_at: iso, excluded: false, ...extra });

test("visitor-day rows: one row per visitor with counters, sessions and top-list keys", () => {
  const { rows, dims } = buildVisitorDayRows(
    "2026-11-02",
    TZ,
    [ev("page_view", "2026-11-02T15:00:00Z"), ev("search", "2026-11-02T15:00:30Z", { query: " Hoodie ", results_count: 0 }), ev("page_view", "2026-11-02T15:01:00Z", { anonymous_user_id: "v2", session_id: "s2" })],
    [{ anonymous_user_id: "v1", session_id: "s1", created_at: "2026-11-02T15:02:00Z", brand_slug: "acme", product_slug: "acme--tee", product_price: 40, destination_url: "https://a.test", excluded: false }],
  );
  assert.equal(rows.length, 2);
  const v1 = rows.find((row) => row.visitor_id === "v1");
  assert.equal(v1.page_views, 1);
  assert.equal(v1.searches, 1);
  assert.equal(v1.zero_result_searches, 1);
  assert.equal(v1.product_visits, 1);
  assert.equal(v1.intent_value, 40);
  assert.deepEqual(v1.session_ids, ["s1"]);
  assert.deepEqual(dims.filter((d) => d.visitor_id === "v1").map((d) => `${d.kind}:${d.key}`).sort(), ["brand_click:acme", "search:hoodie", "zero_search:hoodie"]);
});

test("visitor-day rows: values Postgres or JSON would reject cannot break a day", () => {
  const { rows, dims } = buildVisitorDayRows(
    "2026-11-02",
    TZ,
    [ev("search", "2026-11-02T15:00:00Z", { query: "bad\u0000query" + "x".repeat(5000), results_count: 3, session_id: "s\u00001" })],
    [{ anonymous_user_id: "v1", session_id: "s1", created_at: "2026-11-02T15:02:00Z", brand_slug: "acme", product_slug: "p", product_price: "not-a-number", destination_url: "https://a.test", excluded: false }],
  );
  const json = JSON.stringify(rows) + JSON.stringify(dims);
  assert.ok(!json.includes("\\u0000"), "no NUL characters survive");
  assert.ok(dims.every((d) => d.key.length <= 200), "keys are capped");
  for (const value of Object.values(rows[0])) assert.ok(value !== null && value !== undefined && !(typeof value === "number" && !Number.isFinite(value)), "no null or NaN column values");
});
