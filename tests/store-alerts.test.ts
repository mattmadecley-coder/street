// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateStoreAlerts, mergeStoreAlerts, STORE_ALERT_LIMITS } from "../lib/store-alerts.ts";

const quiet = { stuckOrders: 0, oldestStuckHours: null, needsAttention: 0, priceChanged: 0, soldOut: 0, paymentFailures: 0, disputes: 0, refunds24h: 0, refundCents24h: 0, unavailable: false };
const keys = (alerts) => alerts.map((a) => a.key);

test("a quiet store raises nothing", () => {
  assert.deepEqual(evaluateStoreAlerts(quiet), []);
});

test("a chargeback or a paid item sold out at the brand is urgent", () => {
  const alerts = evaluateStoreAlerts({ ...quiet, disputes: 1, soldOut: 2 });
  assert.deepEqual(keys(alerts), ["chargeback", "sold-out-after-payment"]);
  assert.ok(alerts.every((a) => a.severity === "critical"));
  assert.match(alerts[0].title, /1 chargeback opened/);
  assert.match(alerts[1].title, /2 paid items sold out/);
});

test("orders waiting more than a day warn, and more than three days are urgent", () => {
  const warn = evaluateStoreAlerts({ ...quiet, stuckOrders: 2, oldestStuckHours: 30 })[0];
  assert.equal(warn.key, "orders-stuck");
  assert.equal(warn.severity, "warning");
  assert.match(warn.detail, /30 hours/);
  const urgent = evaluateStoreAlerts({ ...quiet, stuckOrders: 1, oldestStuckHours: STORE_ALERT_LIMITS.stuckCriticalHours + 1 })[0];
  assert.equal(urgent.severity, "critical");
  assert.match(urgent.detail, /3 days/);
});

test("failed payments need a few in a day, a single failure is normal", () => {
  assert.deepEqual(evaluateStoreAlerts({ ...quiet, paymentFailures: 2 }), []);
  assert.deepEqual(keys(evaluateStoreAlerts({ ...quiet, paymentFailures: 3 })), ["payment-failures"]);
});

test("refunds alert by number or by money", () => {
  assert.deepEqual(evaluateStoreAlerts({ ...quiet, refunds24h: 2, refundCents24h: 5000 }), []);
  assert.deepEqual(keys(evaluateStoreAlerts({ ...quiet, refunds24h: 3, refundCents24h: 5000 })), ["refund-spike"]);
  const big = evaluateStoreAlerts({ ...quiet, refunds24h: 1, refundCents24h: 45000 });
  assert.deepEqual(keys(big), ["refund-spike"]);
  assert.match(big[0].detail, /\$450/);
});

test("a brand price change and flagged orders warn", () => {
  const alerts = evaluateStoreAlerts({ ...quiet, priceChanged: 1, needsAttention: 4 });
  assert.deepEqual(keys(alerts), ["brand-price-changed", "orders-need-attention"]);
  assert.match(alerts[1].title, /4 brand orders flagged/);
});

test("when part of the order data cannot be read, it says so instead of staying silent", () => {
  assert.deepEqual(keys(evaluateStoreAlerts({ ...quiet, unavailable: true })), ["store-data-unavailable"]);
});

test("merging puts order alerts in severity order and drops the all clear note", () => {
  const analytics = [{ key: "weak-ctr", severity: "warning", title: "a", detail: "a" }, { key: "all-clear", severity: "info", title: "ok", detail: "ok" }];
  const store = evaluateStoreAlerts({ ...quiet, disputes: 1 });
  assert.deepEqual(keys(mergeStoreAlerts(analytics, store)), ["chargeback", "weak-ctr"]);
  assert.equal(mergeStoreAlerts(analytics, []), analytics);
});
