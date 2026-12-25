// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import * as db from "./fakes/supabase-rest.ts";
import { evaluateStoreAlerts, loadStoreAlertInput, mergeStoreAlerts, STORE_ALERT_LIMITS } from "../lib/store-alerts.ts";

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

const NOW = Date.parse("2026-12-25T18:00:00Z");
const OLD = new Date(NOW - 80 * 3600000).toISOString();
const RECENT = new Date(NOW - 3600000).toISOString();
const PRODUCT = "11111111-1111-4111-8111-111111111111";

function seedAlertRows(includeLive) {
  db.__reset();
  const testOrders = [
    { id: "test", is_test: true, stripe_livemode: false },
    { id: "nonlive", is_test: false, stripe_livemode: false },
    { id: "test-live", is_test: true, stripe_livemode: true },
  ].map(record => ({ status: "paid", fulfillment_status: "queued", paid_at: OLD, ...record }));
  const inactiveOrders = [
    { id: "inactive-cancelled", status: "paid", fulfillment_status: "cancelled" },
    { id: "inactive-returned", status: "paid", fulfillment_status: "returned" },
    { id: "inactive-unpaid", status: "pending", fulfillment_status: "awaiting_payment" },
  ].map(record => ({ is_test: false, stripe_livemode: true, paid_at: OLD, ...record }));
  const liveOrders = includeLive ? [
    { id: "live-stock", status: "paid", fulfillment_status: "queued" },
    { id: "live-price", status: "paid", fulfillment_status: "needs_attention" },
  ].map(record => ({ is_test: false, stripe_livemode: true, paid_at: OLD, ...record })) : [];
  const orders = [...testOrders, ...inactiveOrders, ...liveOrders];
  db.__table("orders", orders);
  db.__table("brand_orders", orders.map(order => ({
    id: `brand-${order.id}`, order_id: order.id, brand_slug: "synthetic", status: order.id === "live-stock" ? "queued" : "needs_attention",
  })));
  db.__table("order_items", orders.map(order => ({
    order_id: order.id, brand_slug: "synthetic", product_id: PRODUCT, variant_external_id: order.id === "live-price" ? "2" : "1", brand_price_cents: 1000,
  })));
  db.__table("brands", [{ slug: "synthetic", name: "Synthetic", store_url: null }]);
  db.__table("product_variants", [
    { product_id: PRODUCT, external_id: "1", available: false, price: 12 },
    { product_id: PRODUCT, external_id: "2", available: true, price: 12 },
  ]);
  const paymentOrders = [...testOrders, ...(includeLive ? [{ id: "inactive-unpaid" }] : [])];
  const disputeOrders = [...testOrders, ...(includeLive ? [{ id: "live-stock" }] : [])];
  db.__table("order_events", [
    ...paymentOrders.flatMap(order => Array.from({ length: 3 }, (_, i) => ({ id: `failed-${order.id}-${i}`, order_id: order.id, kind: "payment_failed", at: RECENT }))),
    ...disputeOrders.map(order => ({ id: `dispute-${order.id}`, order_id: order.id, kind: "dispute_opened", at: RECENT })),
  ]);
  db.__table("order_refunds", disputeOrders.map(order => ({ order_id: order.id, amount: 450, refunded_at: RECENT })));
}

test("test and nonlive rows never raise operational alerts even if paid or flagged", async () => {
  seedAlertRows(false);
  const result = await loadStoreAlertInput(NOW);
  assert.deepEqual(result, quiet);
  assert.deepEqual(evaluateStoreAlerts(result), []);
});

test("genuine paid fulfillment alerts and live unpaid payment failures still work", async () => {
  seedAlertRows(true);
  const result = await loadStoreAlertInput(NOW);
  assert.deepEqual(result, {
    stuckOrders: 2, oldestStuckHours: 80, needsAttention: 1, priceChanged: 1, soldOut: 1,
    paymentFailures: 3, disputes: 1, refunds24h: 1, refundCents24h: 45000, unavailable: false,
  });
  assert.deepEqual(keys(evaluateStoreAlerts(result)), [
    "chargeback", "sold-out-after-payment", "brand-price-changed", "orders-stuck", "orders-need-attention", "payment-failures", "refund-spike",
  ]);
});