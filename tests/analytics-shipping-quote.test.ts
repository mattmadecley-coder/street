// @ts-nocheck -- run with npm test (Node's built-in runner)
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import * as db from "./fakes/supabase-rest.ts";
import { countShippingQuoteDiagnostics, shippingQuoteMetadata, SHIPPING_QUOTE_OUTCOMES } from "../lib/analytics-shipping-quote.ts";
import { POST } from "../app/api/analytics/route.ts";
import { loadShippingQuoteDiagnostics } from "../lib/analytics-store-funnel.ts";

const REQUESTED = "checkout_shipping_quote_requested";
const RESULT = "checkout_shipping_quote_result";
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

beforeEach(() => {
  db.__reset();
  db.__table("site_events");
});

function send(body, cookies = true) {
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  return POST(new NextRequest("https://streetdotcom.com/api/analytics", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": ua, ...(cookies ? { cookie: `street_visitor_id=${visitorId}; street_session_id=${sessionId}` } : {}) },
    body: JSON.stringify({ sessionId, anonymousUserId: visitorId, ...body }),
  }));
}

test("strict request/result metadata strips all extra fields and accepts only fixed outcomes and bounded integer durations", () => {
  const extra = { postalCode: "30303", email: "test@example.invalid", address: "synthetic street", card: "not a real card", fbclid: "synthetic", error: "free-form" };
  assert.deepEqual(shippingQuoteMetadata(REQUESTED, extra), {});
  for (const outcome of SHIPPING_QUOTE_OUTCOMES) {
    assert.deepEqual(shippingQuoteMetadata(RESULT, { ...extra, outcome, durationMs: 2900 }), { outcome, durationMs: 2900 });
  }
  for (const durationMs of [-1, 1.5, Infinity, NaN, 120001, "2900", null]) {
    assert.equal(shippingQuoteMetadata(RESULT, { outcome: "quoted", durationMs }), null);
  }
  assert.equal(shippingQuoteMetadata(RESULT, { outcome: "some address or error", durationMs: 50 }), null);
  assert.equal(shippingQuoteMetadata(RESULT, { outcome: "aborted", durationMs: 50 }), null);
});

test("real analytics route stores only authorized diagnostics fields and ignores malformed result rows", async () => {
  const extra = { postalCode: "30303", email: "test@example.invalid", address: "synthetic street", card: "not a real card", fbclid: "synthetic" };
  const topLevel = { query: extra.email, path: "/checkout?postalCode=30303", referrer: "https://example.invalid/synthetic", sourceComponent: extra.address, utmSource: extra.card, eventId: extra.email, brandSlug: extra.address };
  assert.equal((await send({ eventType: REQUESTED, ...topLevel, metadata: extra })).status, 202);
  assert.equal((await send({ eventType: RESULT, ...topLevel, metadata: { ...extra, outcome: "fallback", durationMs: 9300 } })).status, 202);
  assert.equal((await send({ eventType: RESULT, metadata: { outcome: "aborted", durationMs: 4 } })).status, 202);
  assert.equal((await send({ eventType: RESULT, metadata: { outcome: "quoted", durationMs: 120001 } })).status, 202);
  assert.equal((await send({ eventType: REQUESTED }, false)).status, 202);
  const rows = db.__rows("site_events");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].metadata, {});
  assert.deepEqual(rows[1].metadata, { outcome: "fallback", durationMs: 9300 });
  for (const row of rows) {
    assert.equal(row.source_component, "checkout");
    assert.equal(row.path, "/checkout");
    assert.equal(row.query, null);
    assert.equal(row.referrer, null);
    assert.equal(row.utm_source, null);
    assert.equal(row.brand_slug, null);
    assert.ok(!JSON.stringify(row).includes("test@example.invalid"));
    assert.ok(!JSON.stringify(row).includes("30303"));
  }
});

test("report separates fallback, failures and incomplete tracking; average and percentile use only valid results", () => {
  const rows = [
    ...Array.from({ length: 9 }, () => ({ event_type: REQUESTED, metadata: {} })),
    ...SHIPPING_QUOTE_OUTCOMES.map((outcome, i) => ({ event_type: RESULT, metadata: { outcome, durationMs: 1000 * (i + 1) } })),
    { event_type: RESULT, metadata: { outcome: "aborted", durationMs: 500 } },
    { event_type: RESULT, metadata: { outcome: "quoted", durationMs: -1 } },
    { event_type: "checkout_started", metadata: {} },
  ];
  const report = countShippingQuoteDiagnostics(rows);
  assert.equal(report.requests, 9);
  assert.equal(report.results, 7);
  assert.deepEqual(report.outcomes, Object.fromEntries(SHIPPING_QUOTE_OUTCOMES.map(outcome => [outcome, 1])));
  assert.equal(report.avgDurationMs, 4000);
  assert.equal(report.p95DurationMs, 7000);
  assert.equal(countShippingQuoteDiagnostics(rows.slice(0, 9)).avgDurationMs, null);
  assert.equal(countShippingQuoteDiagnostics([]).p95DurationMs, null);
});

test("range report reads only diagnostic events, excludes flagged rows, and pages past 1,000 without falsely showing zero", async () => {
  const from = Date.parse("2026-12-24T00:00:00Z");
  const to = from + 86400000;
  const created_at = new Date(from + 3600000).toISOString();
  db.__table("site_events", [
    ...Array.from({ length: 1001 }, (_, i) => ({ id: String(i), event_type: REQUESTED, metadata: {}, created_at, excluded: false })),
    { id: "success", event_type: RESULT, metadata: { outcome: "quoted", durationMs: 2900 }, created_at, excluded: false },
    { id: "excluded", event_type: RESULT, metadata: { outcome: "timeout", durationMs: 25000 }, created_at, excluded: true },
    { id: "before", event_type: RESULT, metadata: { outcome: "http_error", durationMs: 12 }, created_at: new Date(from - 1).toISOString(), excluded: false },
    { id: "after", event_type: RESULT, metadata: { outcome: "http_error", durationMs: 12 }, created_at: new Date(to).toISOString(), excluded: false },
    { id: "other", event_type: "checkout_started", metadata: {}, created_at, excluded: false },
  ]);
  const report = await loadShippingQuoteDiagnostics(from, to);
  assert.equal(report.requests, 1001);
  assert.equal(report.results, 1);
  assert.equal(report.outcomes.quoted, 1);
  assert.equal(report.outcomes.timeout, 0);
  assert.equal(report.outcomes.http_error, 0);
  assert.equal(report.avgDurationMs, 2900);
  assert.equal(report.p95DurationMs, 2900);
  db.__drop("site_events");
  assert.equal(await loadShippingQuoteDiagnostics(from, to), null);
});