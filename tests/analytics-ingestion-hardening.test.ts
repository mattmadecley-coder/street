// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import * as db from "./fakes/supabase-rest.ts";
import { trackEventForBurstGuard, PER_TYPE_SESSION_CAPS, HARD_SESSION_EVENT_CAP } from "../lib/bot-guard.ts";
import { createErrorEventGate } from "../lib/error-event-gate.ts";
import { limitMetadata, MAX_METADATA_CHARS, MAX_ANALYTICS_BODY_CHARS } from "../lib/analytics-limits.ts";

const { POST } = await import("../app/api/analytics/route.ts");

let flagCalls;
beforeEach(() => {
  db.__reset();
  db.__table("site_events");
  db.__table("audit_log");
  flagCalls = [];
  db.__rpc("set_visitor_flag", (body) => { flagCalls.push(body); return null; });
});

// ---- the guard -------------------------------------------------------------

const runSession = (events) => {
  const sessionId = randomUUID();
  return events.map((type) => trackEventForBurstGuard(sessionId, type));
};

test("a looping error is cut off at its cap and everything else in the session is still kept", () => {
  const sessionId = randomUUID();
  const decisions = Array.from({ length: 1000 }, () => trackEventForBurstGuard(sessionId, "unhandled_rejection"));
  assert.equal(decisions.filter((d) => !d.drop).length, PER_TYPE_SESSION_CAPS.unhandled_rejection, "only the cap is stored");
  assert.equal(decisions.filter((d) => d.drop).length, 1000 - PER_TYPE_SESSION_CAPS.unhandled_rejection);
  // The same session's shopping events are not dropped by the noise cap.
  assert.equal(trackEventForBurstGuard(sessionId, "product_view").drop, false);
});

test("each capped type has its own counter", () => {
  const sessionId = randomUUID();
  for (let i = 0; i < PER_TYPE_SESSION_CAPS.javascript_error; i += 1) assert.equal(trackEventForBurstGuard(sessionId, "javascript_error").drop, false);
  assert.equal(trackEventForBurstGuard(sessionId, "javascript_error").drop, true);
  assert.equal(trackEventForBurstGuard(sessionId, "unhandled_rejection").drop, false, "other types are counted separately");
  assert.equal(trackEventForBurstGuard(sessionId, "page_performance").drop, false);
});

test("a normal busy session, up to the 99.9th percentile seen live (218 events), loses nothing", () => {
  const mix = ["page_view", "product_impression", "product_view", "product_click", "search", "add_to_cart", "outbound_click_intent", "filter_applied"];
  const decisions = runSession(Array.from({ length: 218 }, (_, i) => (i < 3 ? "page_performance" : mix[i % mix.length]) /* page_performance: live max is 8 per session */));
  assert.equal(decisions.filter((d) => d.drop).length, 0);
});

test("the existing broken-image rule is unchanged: 10 are kept, the 11th is dropped", () => {
  const sessionId = randomUUID();
  const kept = Array.from({ length: 10 }, () => trackEventForBurstGuard(sessionId, "broken_image")).filter((d) => !d.drop).length;
  assert.equal(kept, 10);
  assert.equal(trackEventForBurstGuard(sessionId, "broken_image").drop, true);
});

test("the existing flag rule is unchanged: one flag, on the 251st event", () => {
  const sessionId = randomUUID();
  const decisions = Array.from({ length: 300 }, () => trackEventForBurstGuard(sessionId, "page_view"));
  const flagged = decisions.map((d, i) => (d.flagging ? i + 1 : null)).filter(Boolean);
  assert.deepEqual(flagged, [251]);
  assert.match(decisions[250].reason, /event volume/);
});

test("no session can write more than the hard cap in one window, whatever the event type", () => {
  const sessionId = randomUUID();
  const decisions = Array.from({ length: HARD_SESSION_EVENT_CAP + 50 }, () => trackEventForBurstGuard(sessionId, "page_view"));
  assert.equal(decisions.filter((d) => !d.drop).length, HARD_SESSION_EVENT_CAP);
  assert.equal(decisions.slice(HARD_SESSION_EVENT_CAP).every((d) => d.drop), true);
});

test("a looping error cannot use up the session's budget and cause real events to be lost", () => {
  const sessionId = randomUUID();
  for (let i = 0; i < 5000; i += 1) trackEventForBurstGuard(sessionId, "unhandled_rejection");
  const shopping = Array.from({ length: 200 }, () => trackEventForBurstGuard(sessionId, "product_view"));
  assert.equal(shopping.filter((d) => d.drop).length, 0);
});

test("inventing event-type names does not get around the cap", () => {
  const sessionId = randomUUID();
  const decisions = Array.from({ length: HARD_SESSION_EVENT_CAP + 20 }, (_, i) => trackEventForBurstGuard(sessionId, `made_up_${i}`));
  assert.equal(decisions.filter((d) => !d.drop).length, HARD_SESSION_EVENT_CAP);
});

test("counters start fresh after the 30-minute window", (t) => {
  const sessionId = randomUUID();
  const realNow = Date.now();
  let now = realNow;
  t.mock.method(Date, "now", () => now);
  for (let i = 0; i < PER_TYPE_SESSION_CAPS.unhandled_rejection + 5; i += 1) trackEventForBurstGuard(sessionId, "unhandled_rejection");
  assert.equal(trackEventForBurstGuard(sessionId, "unhandled_rejection").drop, true);
  now = realNow + 31 * 60_000;
  assert.equal(trackEventForBurstGuard(sessionId, "unhandled_rejection").drop, false);
});

// ---- the browser gate ------------------------------------------------------

test("the browser sends an identical error once per page load, however often it repeats", () => {
  const allow = createErrorEventGate();
  const sent = Array.from({ length: 1000 }, () => allow("unhandled_rejection", "Cannot read properties of undefined (reading 'M_ID')")).filter(Boolean);
  assert.equal(sent.length, 1);
});

test("distinct errors are capped per type, types are independent, unknown types always pass", () => {
  const allow = createErrorEventGate();
  const rejections = Array.from({ length: 50 }, (_, i) => allow("unhandled_rejection", `error ${i}`)).filter(Boolean);
  assert.equal(rejections.length, 5);
  assert.equal(allow("javascript_error", "a script error"), true);
  const images = Array.from({ length: 30 }, (_, i) => allow("broken_image", `https://cdn.example/${i}.jpg`)).filter(Boolean);
  assert.equal(images.length, 10);
  for (const type of ["page_view", "product_view", "product_click", "search", "add_to_cart"]) {
    assert.equal(Array.from({ length: 100 }, () => allow(type, "same")).every(Boolean), true, type);
  }
});

// ---- size limits -----------------------------------------------------------

test("small metadata is stored unchanged, oversized metadata becomes a marker, non-objects become empty", () => {
  const small = { message: "boom", line: 4 };
  assert.deepEqual(limitMetadata(small), small);
  const big = { blob: "x".repeat(MAX_METADATA_CHARS + 10) };
  const limited = limitMetadata(big);
  assert.equal(limited.truncated, true);
  assert.ok(limited.originalChars > MAX_METADATA_CHARS);
  assert.deepEqual(limitMetadata(undefined), {});
  assert.deepEqual(limitMetadata("text"), {});
  assert.deepEqual(limitMetadata(null), {});
});

// ---- through the real route -------------------------------------------------

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function makeVisitor() {
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const send = (event, headers = {}) =>
    POST(new NextRequest("https://streetdotcom.com/api/analytics", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": UA, cookie: `street_visitor_id=${visitorId}; street_session_id=${sessionId}`, ...headers },
      body: typeof event === "string" ? event : JSON.stringify({ anonymousUserId: visitorId, sessionId, ...event }),
    }));
  return { visitorId, sessionId, send };
}

test("replaying the Nov 27 pattern (1,000 identical rejections from one session) stores only the cap", async () => {
  const visitor = makeVisitor();
  const statuses = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const response = await visitor.send({ eventType: "unhandled_rejection", path: "/products/x", metadata: { reason: "Cannot read properties of undefined (reading 'M_ID')" } });
    statuses.add(response.status);
  }
  assert.deepEqual([...statuses], [202], "the browser is never told anything different");
  assert.equal(db.__rows("site_events").length, PER_TYPE_SESSION_CAPS.unhandled_rejection);
  assert.equal(flagCalls.length, 1, "the visitor is still flagged once the session passes 250 events");
  assert.deepEqual(flagCalls[0], { p_visitor: visitor.visitorId, p_status: "flagged" });
});

test("a normal browsing session arrives in full, with all the events shoppers produce", async () => {
  const visitor = makeVisitor();
  const types = ["page_view", "product_view", "product_click", "search", "add_to_cart", "page_performance", "product_impression", "outbound_click_intent"];
  for (let i = 0; i < 120; i += 1) await visitor.send({ eventType: types[i % types.length], path: "/catalog", query: i % 8 === 3 ? "denim" : undefined });
  const rows = db.__rows("site_events");
  assert.equal(rows.length, 120);
  for (const type of types) assert.ok(rows.some((row) => row.event_type === type), type);
  assert.equal(flagCalls.length, 0);
});

test("no session can store more than the hard cap", async () => {
  const visitor = makeVisitor();
  for (let i = 0; i < HARD_SESSION_EVENT_CAP + 5; i += 1) await visitor.send({ eventType: "page_view", path: "/" });
  assert.equal(db.__rows("site_events").length, HARD_SESSION_EVENT_CAP);
});

test("an oversized body is refused with 413 and stores nothing", async () => {
  const visitor = makeVisitor();
  const response = await visitor.send({ eventType: "page_view", metadata: { blob: "x".repeat(MAX_ANALYTICS_BODY_CHARS) } });
  assert.equal(response.status, 413);
  assert.equal(db.__rows("site_events").length, 0);
});

test("a request that declares an oversized length is refused before it is read", async () => {
  const visitor = makeVisitor();
  const response = await visitor.send({ eventType: "page_view" }, { "content-length": String(MAX_ANALYTICS_BODY_CHARS + 1) });
  assert.equal(response.status, 413);
  assert.equal(db.__rows("site_events").length, 0);
});

test("oversized metadata that fits in the body is stored as a small marker; normal metadata is untouched", async () => {
  const visitor = makeVisitor();
  assert.equal((await visitor.send({ eventType: "javascript_error", metadata: { blob: "y".repeat(MAX_METADATA_CHARS + 100) } })).status, 202);
  assert.equal((await visitor.send({ eventType: "javascript_error", metadata: { message: "boom", line: 7 } })).status, 202);
  const [oversized, normal] = db.__rows("site_events");
  assert.equal(oversized.metadata.truncated, true);
  assert.deepEqual(normal.metadata, { message: "boom", line: 7 });
});

test("existing behavior is unchanged: no identity is ignored, a mismatched id is ignored, bad JSON gets 202, a missing type gets 400", async () => {
  const visitor = makeVisitor();
  const anonymous = await POST(new NextRequest("https://streetdotcom.com/api/analytics", { method: "POST", headers: { "user-agent": UA }, body: JSON.stringify({ eventType: "page_view" }) }));
  assert.equal(anonymous.status, 202);
  assert.deepEqual(await anonymous.json(), { ok: true, ignored: true });
  const wrongId = await visitor.send({ eventType: "page_view", anonymousUserId: randomUUID() });
  assert.deepEqual(await wrongId.json(), { ok: true, ignored: true });
  const badJson = await visitor.send("{not json");
  assert.equal(badJson.status, 202);
  assert.equal((await visitor.send({ path: "/" })).status, 400);
  assert.equal(db.__rows("site_events").length, 0);
});
