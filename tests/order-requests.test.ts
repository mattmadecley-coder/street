// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRequest } from "../lib/order-requests.ts";

const DAY = 24 * 3600_000;
const NOW = Date.parse("2026-12-20T12:00:00Z");
const paid = { status: "paid", fulfillment_status: "queued", paid_at: "2026-12-10T12:00:00Z" };
const queued = [{ status: "queued", shipped_at: null, delivered_at: null }];
const shipped = (daysAgo, field = "delivered_at") => [{ status: "delivered", shipped_at: new Date(NOW - (daysAgo + 3) * DAY).toISOString(), delivered_at: field === "delivered_at" ? new Date(NOW - daysAgo * DAY).toISOString() : null }];

test("nothing can be cancelled or returned before it is paid", () => {
  assert.equal(evaluateRequest({ ...paid, status: "pending" }, queued, "cancel", 30, NOW).allowed, false);
  assert.equal(evaluateRequest({ ...paid, status: "cancelled" }, queued, "return", 30, NOW).allowed, false);
});

test("cancelling before anything was bought from the brand is instant", () => {
  assert.deepEqual(evaluateRequest(paid, queued, "cancel", 30, NOW), { allowed: true, mode: "instant_cancel" });
  const two = [...queued, { status: "queued", shipped_at: null, delivered_at: null }];
  assert.deepEqual(evaluateRequest(paid, two, "cancel", 30, NOW), { allowed: true, mode: "instant_cancel" });
});

test("once a brand order is placed, cancelling is a request for a person to handle", () => {
  const placed = [{ status: "placed", shipped_at: null, delivered_at: null }];
  assert.deepEqual(evaluateRequest(paid, placed, "cancel", 30, NOW), { allowed: true, mode: "manual" });
  const mixed = [...queued, ...placed];
  assert.deepEqual(evaluateRequest(paid, mixed, "cancel", 30, NOW), { allowed: true, mode: "manual" });
});

test("a shipped order cannot be cancelled, and an unshipped one cannot be returned", () => {
  assert.equal(evaluateRequest(paid, shipped(2), "cancel", 30, NOW).allowed, false);
  assert.equal(evaluateRequest(paid, queued, "return", 30, NOW).allowed, false);
});

test("returns are open for the return window after delivery", () => {
  assert.deepEqual(evaluateRequest(paid, shipped(5), "return", 30, NOW), { allowed: true, mode: "manual" });
  assert.deepEqual(evaluateRequest(paid, shipped(30), "return", 30, NOW), { allowed: true, mode: "manual" });
  const late = evaluateRequest(paid, shipped(31), "return", 30, NOW);
  assert.equal(late.allowed, false);
  assert.match(late.message, /30 days/);
  // The window follows the setting, not a fixed 30.
  assert.equal(evaluateRequest(paid, shipped(31), "return", 45, NOW).allowed, true);
});

test("the return window counts from shipping when there is no delivery date yet", () => {
  assert.equal(evaluateRequest(paid, shipped(10, "shipped_at"), "return", 30, NOW).allowed, true);
});

test("a second request while one is open, and orders already cancelled or returned, are refused", () => {
  assert.equal(evaluateRequest(paid, queued, "cancel", 30, NOW, true).allowed, false);
  assert.equal(evaluateRequest({ ...paid, fulfillment_status: "cancelled" }, queued, "cancel", 30, NOW).allowed, false);
  assert.equal(evaluateRequest({ ...paid, fulfillment_status: "returned" }, shipped(2), "return", 30, NOW).allowed, false);
});
