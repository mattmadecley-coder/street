// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { summarizeStoreOrders } from "../lib/admin-store-report.ts";

const order = (id, total, fee = 0, extra = {}) => ({ id, total_cents: total, tax_cents: 0, stripe_fee_cents: fee, is_test: false, ...extra });
const item = (order_id, brand_slug, brandPrice, street = 5000) => ({ order_id, brand_slug, quantity: 1, street_price_cents: street, unit_price: street / 100, brand_price_cents: brandPrice });
const brandOrder = (order_id, brand_slug, extra = {}) => ({ order_id, brand_slug, status: "queued", brand_shipping_cents: 400, actual_cost_cents: null, ...extra });

test("an empty range gives zeros", () => {
  const report = summarizeStoreOrders([], [], [], []);
  assert.equal(report.orders, 0);
  assert.equal(report.profitCents, 0);
  assert.deepEqual(report.byBrand, []);
});

test("profit is what was paid, less brand prices, brand delivery, Stripe's fee and refunds", () => {
  const report = summarizeStoreOrders(
    [order("o1", 12800, 300)],
    [item("o1", "alpha", 4000), item("o1", "beta", 4000)],
    [brandOrder("o1", "alpha"), brandOrder("o1", "beta")],
    [],
  );
  assert.equal(report.orders, 1);
  assert.equal(report.paidCents, 12800);
  assert.equal(report.costCents, 8800);
  assert.equal(report.feeCents, 300);
  assert.equal(report.profitCents, 3700);
  assert.equal(report.allCostsKnown, false, "costs are still estimates until the real ones are entered");
});

test("real costs replace the estimate and mark the numbers as final", () => {
  const report = summarizeStoreOrders(
    [order("o1", 12800)],
    [item("o1", "alpha", 4000)],
    [brandOrder("o1", "alpha", { actual_cost_cents: 4700, status: "placed" })],
    [],
  );
  assert.equal(report.costCents, 4700);
  assert.equal(report.allCostsKnown, true);
});

test("a cancelled brand part costs nothing and its refund comes off the sales", () => {
  const report = summarizeStoreOrders(
    [order("o2", 10800)],
    [item("o2", "alpha", 4000), item("o2", "beta", 4000)],
    [brandOrder("o2", "alpha"), brandOrder("o2", "beta", { status: "cancelled" })],
    [{ order_id: "o2", amount: "54.00" }],
  );
  assert.equal(report.refundedCents, 5400);
  assert.equal(report.salesCents, 5400);
  assert.equal(report.costCents, 4400);
  assert.equal(report.profitCents, 1000);
  assert.deepEqual(report.byBrand, [{ label: "alpha", count: 1 }]);
});

test("test orders are counted and reported separately, brands are ranked by orders", () => {
  const report = summarizeStoreOrders(
    [order("a", 5400, 0, { is_test: true }), order("b", 5400), order("c", 5400)],
    [],
    [brandOrder("a", "beta"), brandOrder("b", "alpha"), brandOrder("c", "alpha")],
    [],
  );
  assert.equal(report.orders, 3);
  assert.equal(report.testOrders, 1);
  assert.deepEqual(report.byBrand, [{ label: "alpha", count: 2 }, { label: "beta", count: 1 }]);
});
