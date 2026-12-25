import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import * as db from "./fakes/supabase-rest";
import { countWork, listOrders, loadQueue } from "@/lib/admin-orders-data";
import { isLiveOrder, isLiveFulfillmentOrder, canManageOrderFulfillment } from "@/lib/order-mode";

const date = "2026-12-22T00:00:00Z";
const id = (n: number) => "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
function order(n: number, flags: { is_test: boolean | null; stripe_livemode: boolean | null }, status = "paid", fulfillment_status = "queued") {
  return { id: id(n), order_number: "ST-" + n, status, fulfillment_status, ...flags, placed_at: date, paid_at: status === "paid" ? date : null, email: "fixture@example.invalid", ship_to: null };
}
const live = { is_test: false, stripe_livemode: true };
const testMode = { is_test: true, stripe_livemode: false };
const unsure = { is_test: false, stripe_livemode: false };
const mismatch = { is_test: true, stripe_livemode: true };
const missingMode = { is_test: null, stripe_livemode: null };
function brandOrder(n: number, parent: number, status = "queued", brand = "example") {
  return { id: id(20000 + n), order_id: id(parent), brand_slug: brand, status, brand_subtotal_cents: 1000, brand_shipping_cents: 800 };
}
beforeEach(() => {
  db.__reset();
  db.__table("orders", [
    order(1, live), order(2, live, "paid", "needs_attention"), order(3, live, "paid", "placed"),
    order(4, testMode), order(5, unsure), order(6, mismatch), order(7, missingMode), order(8, live, "pending", "awaiting_payment"),
    order(9, live, "paid", "cancelled"), order(10, live, "paid", "returned"), order(11, testMode, "pending", "awaiting_payment"),
  ]);
  db.__table("brand_orders", [
    brandOrder(1, 1), brandOrder(2, 2, "needs_attention"), brandOrder(3, 3, "placed"),
    brandOrder(4, 4), brandOrder(5, 5), brandOrder(6, 6), brandOrder(7, 7),
    brandOrder(8, 8), brandOrder(9, 9), brandOrder(10, 10), brandOrder(11, 11), brandOrder(12, 999),
  ]);
  db.__table("order_requests", [1, 3, 4, 5, 6, 7, 8, 11, 999].map((n) => ({ id: id(10000+n), order_id: id(n), status: "requested" })));
  db.__table("order_items", []);
  db.__table("brands", [{ slug: "example", name: "Fixture brand", store_url: null }]);
  db.__table("product_variants", []);
});

test("to-buy count and actual queue agree and include only live paid active fulfillment parents", async () => {
  assert.deepEqual(await countWork(), { toBuy: 2, requests: 2 });
  const groups = await loadQueue();
  assert.deepEqual(groups.flatMap((group) => group.toBuy.map((entry) => entry.order.id)).sort(), [id(1), id(2)]);
  assert.deepEqual(groups.flatMap((group) => group.waiting.map((entry) => entry.order.id)), [id(3)]);
});
test("test/nonlive paid and unpaid records remain in Test orders but never real order or request views", async () => {
  const ids = async (view: "all" | "progress" | "unpaid" | "test" | "requests") => (await listOrders(view, "")).map(o => o.id).sort();
  assert.deepEqual(await ids("test"), [id(4), id(5), id(6), id(7), id(11)].sort());
  assert.deepEqual(await ids("all"), [id(1), id(2), id(3), id(9), id(10)].sort());
  assert.deepEqual(await ids("progress"), [id(1), id(2), id(3)]);
  assert.deepEqual(await ids("unpaid"), [id(8)]);
  assert.deepEqual(await ids("requests"), [id(1), id(3)]);
});
test("test rows cannot consume the limited queue page or inflate exact badge count", async () => {
  for (let i = 0; i < 600; i++) db.__push("brand_orders", brandOrder(100+i, 4));
  assert.deepEqual(await countWork(), { toBuy: 2, requests: 2 });
  assert.equal((await loadQueue()).flatMap(group => group.toBuy).length, 2);
});
test("mode is fail-closed when flags disagree, and production never allows test-order fulfillment", () => {
  const original = process.env.STREET_ENV;
  try {
    process.env.STREET_ENV = "production";
    assert.equal(canManageOrderFulfillment(live), true);
    for (const flags of [testMode, unsure, mismatch, missingMode]) {
      assert.equal(isLiveOrder(flags), false);
      assert.equal(canManageOrderFulfillment(flags), false);
      assert.equal(isLiveFulfillmentOrder({ ...flags, status: "paid", fulfillment_status: "queued" }), false);
    }
    process.env.STREET_ENV = "staging";
    assert.equal(canManageOrderFulfillment(testMode), true);
    assert.equal(canManageOrderFulfillment(live), false);
    assert.equal(canManageOrderFulfillment(unsure), false);
  } finally {
    if (original === undefined) delete process.env.STREET_ENV; else process.env.STREET_ENV = original;
  }
});
