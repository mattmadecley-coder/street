// @ts-nocheck -- run with `npm test`. Talks to the in-memory stand-in for the database (tests/fakes/supabase-rest.ts).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { finishQuote, planCart } from "../lib/checkout-quote.ts";
import {
  cancelUnpaidOrder, cleanEmail, cleanShipTo, createPendingOrder, ensureCustomer, getOrderById, getOrderByNumber, getOrderByPaymentIntent,
  getBrandOrders, getOrderItems, linkOrdersToCustomer, markOrderPaid, tokenMatches, attachPaymentIntent, customerKey,
} from "../lib/orders.ts";

const TABLES = ["orders", "order_items", "brand_orders", "order_events", "customers"];
let counter = 10000;
function setup() {
  db.__reset();
  for (const name of TABLES) db.__table(name);
  counter = 10000;
  db.__rpc("next_order_number", () => `ST-${++counter}`);
}
beforeEach(setup);

const P1 = "11111111-1111-4111-8111-111111111111";
const product = {
  id: P1, handle: "tee", title: "Tee", description: "", tags: [], sourceUrl: "https://alpha.example/products/tee", image: null, price: 50, streetPrice: 60,
  stockStatus: "in_stock", active: true, hidden: false, deleted: false, stored: { type: null, shipDaysMin: null, shipDaysMax: null, note: null, manual: false },
  brand: { slug: "alpha", name: "Alpha", storeUrl: "https://alpha.example", active: true, resaleEnabled: true, shipCountries: null, flatRateCents: null, flatRateName: null, shipDaysMin: null, shipDaysMax: null },
  variants: [],
};
const shipTo = { name: "Ada Lovelace", phone: "", line1: "1 Main St", line2: "", city: "Atlanta", state: "GA", postalCode: "30303", country: "US" };

function quote() {
  const plan = planCart([{ productId: P1, quantity: 2, note: "medium" }], [product], "US");
  return finishQuote(plan, { alpha: { name: "Standard", cents: 800, source: "flat", daysMin: 3, daysMax: 5 } }, "US");
}
async function newOrder(overrides = {}) {
  return createPendingOrder({ quote: quote(), email: "ada@example.com", shipTo, note: "leave at door", preorderAcknowledged: false, dutiesAcknowledged: false, livemode: false, markupPct: 20, ...overrides });
}

test("a new order is saved unpaid with its items and one brand order, priced by the server", async () => {
  const created = await newOrder();
  assert.equal(created.orderNumber, "ST-10001");
  const order = await getOrderById(created.orderId);
  assert.equal(order.status, "pending");
  assert.equal(order.fulfillment_status, "awaiting_payment");
  assert.equal(order.subtotal_cents, 12000);
  assert.equal(order.shipping_cents, 800);
  assert.equal(order.processing_fee_cents, 414);
  assert.equal(order.total_cents, 13214);
  assert.equal(order.is_test, true);
  const items = await getOrderItems(created.orderId);
  assert.equal(items.length, 1);
  assert.equal(items[0].street_price_cents, 6000);
  assert.equal(items[0].brand_price_cents, 5000);
  assert.equal(items[0].customer_note, "medium");
  const [brandOrder] = await getBrandOrders(created.orderId);
  assert.equal(brandOrder.brand_slug, "alpha");
  assert.equal(brandOrder.status, "awaiting_payment");
  assert.equal(brandOrder.brand_subtotal_cents, 10000);
  assert.ok(db.__rows("order_events").some((e) => e.kind === "created"));
});

test("orders are found by number and payment id, and only by well-formed values", async () => {
  const created = await newOrder();
  await attachPaymentIntent(created.orderId, "pi_123");
  assert.equal((await getOrderByNumber("ST-10001")).id, created.orderId);
  assert.equal((await getOrderByPaymentIntent("pi_123")).id, created.orderId);
  assert.equal(await getOrderByNumber("ST-1; drop table orders"), null);
  assert.equal(await getOrderByPaymentIntent("pi_123&status=eq.paid"), null);
  assert.equal(await getOrderById("not-a-uuid"), null);
});

test("the order link token must match exactly", async () => {
  const created = await newOrder();
  const order = await getOrderById(created.orderId);
  assert.equal(tokenMatches(order, created.accessToken), true);
  const different = created.accessToken.endsWith("x") ? "y" : "x";
  assert.equal(tokenMatches(order, created.accessToken.slice(0, -1) + different), false);
  assert.equal(tokenMatches(order, ""), false);
  assert.equal(tokenMatches(order, undefined), false);
  assert.equal(tokenMatches({ access_token: null }, "anything"), false);
});

test("payment marks the order paid and queues it; a second report changes nothing", async () => {
  const created = await newOrder();
  const order = await getOrderById(created.orderId);
  const first = await markOrderPaid(order, { amountReceived: 13214, livemode: false, feeCents: 400 });
  assert.equal(first.newlyPaid, true);
  assert.equal(first.order.status, "paid");
  const stored = await getOrderById(created.orderId);
  assert.equal(stored.fulfillment_status, "queued");
  assert.ok(stored.paid_at);
  assert.equal((await getBrandOrders(created.orderId))[0].status, "queued");
  const again = await markOrderPaid(stored, { amountReceived: 13214, livemode: false });
  assert.equal(again.newlyPaid, false);
  assert.equal(db.__rows("order_events").filter((e) => e.kind === "paid").length, 1);
});

test("two reports of the same payment at once still mark it paid only once", async () => {
  const created = await newOrder();
  const order = await getOrderById(created.orderId);
  const results = await Promise.all([markOrderPaid(order, { amountReceived: 13214, livemode: false }), markOrderPaid(order, { amountReceived: 13214, livemode: false })]);
  assert.equal(results.filter((r) => r.newlyPaid).length, 1);
});

test("a payment for a different amount is paid but flagged for a person to look at", async () => {
  const created = await newOrder();
  const result = await markOrderPaid(await getOrderById(created.orderId), { amountReceived: 5000, livemode: false });
  assert.equal(result.newlyPaid, true);
  assert.equal((await getOrderById(created.orderId)).fulfillment_status, "needs_attention");
  assert.ok(db.__rows("order_events").some((e) => e.kind === "amount_mismatch"));
});

test("only an unpaid order can be given up; money that arrives later reopens it", async () => {
  const unpaid = await newOrder();
  assert.equal(await cancelUnpaidOrder(unpaid.orderId, "abandoned"), true);
  assert.equal((await getOrderById(unpaid.orderId)).status, "cancelled");
  assert.equal((await getBrandOrders(unpaid.orderId))[0].status, "cancelled");
  assert.equal(await cancelUnpaidOrder(unpaid.orderId, "again"), false);
  const late = await markOrderPaid(await getOrderById(unpaid.orderId), { amountReceived: 13214, livemode: false });
  assert.equal(late.newlyPaid, true);
  assert.equal((await getOrderById(unpaid.orderId)).status, "paid");
  assert.ok(db.__rows("order_events").some((e) => e.kind === "paid_after_cancel"));

  const paid = await newOrder();
  await markOrderPaid(await getOrderById(paid.orderId), { amountReceived: 13214, livemode: false });
  assert.equal(await cancelUnpaidOrder(paid.orderId, "abandoned"), false);
  assert.equal((await getOrderById(paid.orderId)).status, "paid");
});

test("accounts: one per email in lower case, and earlier guest orders are linked once they sign in", async () => {
  const created = await newOrder();
  const customer = await ensureCustomer(" Ada@Example.com ");
  assert.equal(customer.email, "ada@example.com");
  assert.equal((await ensureCustomer("ada@example.com")).id, customer.id);
  assert.equal(db.__rows("customers").length, 1);
  await linkOrdersToCustomer(customer.id, "ADA@example.com");
  assert.equal((await getOrderById(created.orderId)).customer_id, customer.id);
});

test("emails and addresses are cleaned; unusable ones are refused", () => {
  assert.equal(cleanEmail("  Ada@Example.COM "), "ada@example.com");
  for (const bad of ["", "no-at-sign", "a@b", "a b@c.com", "a@b.com,c@d.com", "<x>@y.com", 42, null]) assert.equal(cleanEmail(bad), null, String(bad));
  assert.deepEqual(cleanShipTo({ ...shipTo, name: "  Ada\n Lovelace  ", country: "us" }), { ...shipTo });
  assert.equal(cleanShipTo({ ...shipTo, name: "" }), null);
  assert.equal(cleanShipTo({ ...shipTo, country: "USA" }), null);
  assert.equal(cleanShipTo(null), null);
});

test("the customer key hides the email but is the same for the same address", () => {
  assert.equal(customerKey("Ada@Example.com"), customerKey(" ada@example.com"));
  assert.notEqual(customerKey("ada@example.com"), customerKey("bob@example.com"));
  assert.ok(!customerKey("ada@example.com").includes("ada"));
});
