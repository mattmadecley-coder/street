// @ts-nocheck -- run with `npm test`. Talks to the in-memory stand-in for the database (tests/fakes/supabase-rest.ts).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { clearCommerceSettingsCache } from "../lib/commerce-settings.ts";
import {
  cancelBrandOrder, cancelPaidOrder, cleanUrl, clearBrandOrderFlag, completeReturn, declineRequest, deriveFulfillment, flagBrandOrder, markBrandOrderDelivered,
  markBrandOrderPlaced, parseMoneyToCents, refundAmount, saveBrandTracking, saveInternalNote, sendDelayNote, syncOrderFulfillment,
} from "../lib/admin-orders.ts";

const ORDER = "11111111-1111-4111-8111-111111111111";
const B1 = "22222222-2222-4222-8222-222222222221";
const B2 = "22222222-2222-4222-8222-222222222222";
const REQ = "33333333-3333-4333-8333-333333333333";

function seed({ fulfillment = "queued", brands = ["queued", "queued"], total = 12800 } = {}) {
  db.__reset();
  for (const name of ["orders", "order_items", "brand_orders", "order_events", "order_refunds", "order_requests", "commerce_settings"]) db.__table(name);
  clearCommerceSettingsCache();
  db.__push("orders", { id: ORDER, external_id: "ST-10001", order_number: "ST-10001", email: "ada@example.com", status: "paid", fulfillment_status: fulfillment, placed_at: "2026-12-10T00:00:00Z", paid_at: "2026-12-10T00:01:00Z", total_cents: total, subtotal_cents: total - 800, shipping_cents: 800, tax_cents: 0, access_token: "tok", is_test: false, stripe_livemode: true, ship_to: null });
  brands.forEach((status, i) => db.__push("brand_orders", { id: i === 0 ? B1 : B2, order_id: ORDER, brand_slug: i === 0 ? "alpha" : "beta", status, brand_subtotal_cents: 5000, brand_shipping_cents: 400, placed_at: status === "placed" ? "2026-12-11T00:00:00Z" : null, shipped_at: status === "shipped" || status === "delivered" ? "2026-12-12T00:00:00Z" : null, delivered_at: null, note: null }));
}
const events = () => db.__rows("order_events").map((e) => e.kind);
const brand = (id) => db.__rows("brand_orders").find((b) => b.id === id);
const order = () => db.__rows("orders")[0];
const okRefund = (calls = []) => async (input) => { calls.push(input); return { ok: true, refundCents: input.amountCents, stripeRefundId: `re_${calls.length}` }; };
const badRefund = async () => ({ ok: false, message: "Stripe said no" });

beforeEach(() => { process.env.STREET_ENV = "production"; seed(); });

test("the order's overall step follows its brand orders", () => {
  assert.equal(deriveFulfillment(["queued", "queued"], "queued"), "queued");
  assert.equal(deriveFulfillment(["placed", "queued"], "queued"), "partially_placed");
  assert.equal(deriveFulfillment(["placed", "placed"], "queued"), "placed");
  assert.equal(deriveFulfillment(["shipped", "placed"], "placed"), "placed");
  assert.equal(deriveFulfillment(["shipped", "shipped"], "placed"), "shipped");
  assert.equal(deriveFulfillment(["delivered", "shipped"], "shipped"), "shipped");
  assert.equal(deriveFulfillment(["delivered", "delivered"], "shipped"), "delivered");
  assert.equal(deriveFulfillment(["needs_attention", "placed"], "placed"), "needs_attention");
  assert.equal(deriveFulfillment(["cancelled", "shipped"], "placed"), "shipped", "a cancelled part is ignored");
});

test("cancelled, returned and return-requested orders are not moved by brand steps, unless unlocked", () => {
  assert.equal(deriveFulfillment(["placed"], "cancelled"), "cancelled");
  assert.equal(deriveFulfillment(["shipped"], "return_requested"), "return_requested");
  assert.equal(deriveFulfillment(["shipped"], "return_requested", true), "shipped");
  assert.equal(deriveFulfillment(["shipped"], "returned", true), "returned");
});

test("money and links typed by a person are cleaned", () => {
  assert.equal(parseMoneyToCents("12.50"), 1250);
  assert.equal(parseMoneyToCents("$1,200"), 120000);
  assert.equal(parseMoneyToCents("12.345"), null);
  assert.equal(parseMoneyToCents("abc"), null);
  assert.equal(parseMoneyToCents(""), null);
  assert.equal(cleanUrl("https://track.example/1Z"), "https://track.example/1Z");
  assert.equal(cleanUrl("javascript:alert(1)"), null);
  assert.equal(cleanUrl("not a url"), null);
});

test("buying from the brand: marks it placed once, records who, and moves the order along", async () => {
  const first = await markBrandOrderPlaced({ brandOrderId: B1, brandOrderNumber: "#5551", actualCostCents: 5400, actor: "Matt" });
  assert.equal(first.ok, true);
  assert.equal(brand(B1).status, "placed");
  assert.equal(brand(B1).brand_order_number, "#5551");
  assert.equal(brand(B1).actual_cost_cents, 5400);
  assert.equal(brand(B1).placed_by, "Matt");
  assert.equal(order().fulfillment_status, "partially_placed");
  const again = await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" });
  assert.equal(again.ok, false);
  await markBrandOrderPlaced({ brandOrderId: B2, actualCostCents: null, actor: "Matt" });
  assert.equal(order().fulfillment_status, "placed");
  assert.deepEqual(events().filter((k) => k === "brand_order_placed").length, 2);
});

test("an order the shopper cancelled cannot be bought from the brand", async () => {
  seed({ fulfillment: "cancelled", brands: ["cancelled", "cancelled"] });
  const result = await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" });
  assert.equal(result.ok, false);
  assert.match(result.message, /cancelled/);
  assert.equal(brand(B1).status, "cancelled");
});

test("tracking needs the brand order to be bought first, then ships it and notes the missing email service", async () => {
  const early = await saveBrandTracking({ brandOrderId: B1, trackingNumber: "1Z999", actor: "Matt" });
  assert.equal(early.ok, false);
  assert.match(early.message, /bought first/);
  await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" });
  const shipped = await saveBrandTracking({ brandOrderId: B1, carrier: "UPS", trackingNumber: "1Z999", trackingUrl: "https://track.example/1Z999", actor: "Matt" });
  assert.equal(shipped.ok, true);
  assert.match(shipped.message, /no email service/);
  assert.equal(brand(B1).status, "shipped");
  assert.equal(brand(B1).tracking_number, "1Z999");
  assert.ok(brand(B1).shipped_at);
  assert.ok(events().includes("shipped"));
  assert.ok(events().includes("email_not_sent"));
  // Editing the tracking later does not send a second email.
  const fixed = await saveBrandTracking({ brandOrderId: B1, trackingNumber: "1Z000", actor: "Matt" });
  assert.equal(fixed.ok, true);
  assert.doesNotMatch(fixed.message, /email/);
  assert.ok(events().includes("tracking_updated"));
});

test("tracking refuses empty input and non-web links", async () => {
  await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" });
  assert.equal((await saveBrandTracking({ brandOrderId: B1, actor: "Matt" })).ok, false);
  assert.equal((await saveBrandTracking({ brandOrderId: B1, trackingNumber: "1Z", trackingUrl: "javascript:alert(1)", actor: "Matt" })).ok, false);
  assert.equal(brand(B1).status, "placed");
});

test("delivered only follows shipped, and flags can be raised and cleared", async () => {
  assert.equal((await markBrandOrderDelivered({ brandOrderId: B1, actor: "Matt" })).ok, false);
  const noNote = await flagBrandOrder({ brandOrderId: B1, note: "  ", actor: "Matt" });
  assert.equal(noNote.ok, false);
  assert.equal((await flagBrandOrder({ brandOrderId: B1, note: "Sold out at the brand", actor: "Matt" })).ok, true);
  assert.equal(order().fulfillment_status, "needs_attention");
  assert.equal((await clearBrandOrderFlag({ brandOrderId: B1, actor: "Matt" })).ok, true);
  assert.equal(brand(B1).status, "queued");
  assert.equal(order().fulfillment_status, "queued");
  await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" });
  await saveBrandTracking({ brandOrderId: B1, trackingNumber: "1Z", actor: "Matt" });
  const delivered = await markBrandOrderDelivered({ brandOrderId: B1, actor: "Matt" });
  assert.equal(delivered.ok, true);
  assert.ok(brand(B1).delivered_at);
});

test("cancel and refund: takes every unshipped brand order, refunds what is left, and cancels the order", async () => {
  seed({ brands: ["queued", "placed"] });
  db.__push("order_refunds", { id: "r0", order_id: ORDER, amount: "10.00", stripe_refund_id: "re_old" });
  const calls = [];
  const result = await cancelPaidOrder({ orderId: ORDER, reason: "Sold out", actor: "Matt" }, { refund: okRefund(calls), email: async () => ({ sent: false, reason: "not_configured" }) });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].amountCents, 11800, "total less the $10 already refunded");
  assert.equal(calls[0].key, "cancel-all");
  assert.equal(brand(B1).status, "cancelled");
  assert.equal(brand(B2).status, "cancelled");
  assert.equal(order().fulfillment_status, "cancelled");
  assert.match(result.message, /already bought from the brand/);
  assert.ok(events().includes("cancelled"));
});

test("if the refund fails nothing is left half-cancelled", async () => {
  seed({ brands: ["queued", "placed"] });
  const result = await cancelPaidOrder({ orderId: ORDER, reason: "x", actor: "Matt" }, { refund: badRefund, email: async () => ({ sent: false, reason: "not_configured" }) });
  assert.equal(result.ok, false);
  assert.equal(result.message, "Stripe said no");
  assert.equal(brand(B1).status, "queued");
  assert.equal(brand(B2).status, "placed");
  assert.equal(order().fulfillment_status, "queued");
});

test("a shipped order cannot be cancelled and an already-cancelled one is left alone", async () => {
  seed({ brands: ["shipped", "queued"] });
  const calls = [];
  assert.equal((await cancelPaidOrder({ orderId: ORDER, reason: "x", actor: "Matt" }, { refund: okRefund(calls) })).ok, false);
  seed({ fulfillment: "cancelled", brands: ["cancelled", "cancelled"] });
  assert.equal((await cancelPaidOrder({ orderId: ORDER, reason: "x", actor: "Matt" }, { refund: okRefund(calls) })).ok, false);
  assert.equal(calls.length, 0);
});

test("a cancel request is closed when the order is cancelled", async () => {
  db.__push("order_requests", { id: REQ, order_id: ORDER, kind: "cancel", status: "requested", reason: "changed my mind" });
  await cancelPaidOrder({ orderId: ORDER, reason: "Cancelled for the buyer", actor: "Matt" }, { refund: okRefund(), email: async () => ({ sent: true, id: "e" }) });
  assert.equal(db.__rows("order_requests")[0].status, "completed");
});

test("manual refunds need an amount and a reason, never exceed the order, and use a stable key so a double click is one refund", async () => {
  const calls = [];
  const deps = { refund: okRefund(calls), email: async () => ({ sent: true, id: "e" }) };
  assert.equal((await refundAmount({ orderId: ORDER, amountCents: null, reason: "x", actor: "Matt" }, deps)).ok, false);
  assert.equal((await refundAmount({ orderId: ORDER, amountCents: 500, reason: " ", actor: "Matt" }, deps)).ok, false);
  assert.equal((await refundAmount({ orderId: ORDER, amountCents: 2500, reason: "Item was wrong", actor: "Matt" }, deps)).ok, true);
  assert.equal((await refundAmount({ orderId: ORDER, amountCents: 2500, reason: "Item was wrong", actor: "Matt" }, deps)).ok, true);
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(calls[0].key, "manual-2500-0");
});

test("a return is closed with a refund; a full refund marks the order returned", async () => {
  seed({ fulfillment: "return_requested", brands: ["delivered", "delivered"] });
  db.__push("order_requests", { id: REQ, order_id: ORDER, kind: "return", status: "requested", reason: "too small" });
  const calls = [];
  const deps = { refund: async (input) => { calls.push(input); db.__push("order_refunds", { id: `r${calls.length}`, order_id: ORDER, amount: (input.amountCents / 100).toFixed(2), stripe_refund_id: "re_x" }); return { ok: true, refundCents: input.amountCents, stripeRefundId: "re_x" }; }, email: async () => ({ sent: true, id: "e" }) };
  assert.equal((await completeReturn({ requestId: REQ, refundCents: null, note: "", actor: "Matt" }, deps)).ok, false);
  const result = await completeReturn({ requestId: REQ, refundCents: 12000, note: "Arrived fine", actor: "Matt" }, deps);
  assert.equal(result.ok, true);
  assert.equal(calls[0].key, `return-${REQ}`);
  assert.equal(db.__rows("order_requests")[0].status, "completed");
  assert.equal(order().fulfillment_status, "delivered", "only $120 of $128 came back, so it is not marked returned, but it is no longer waiting on a return");
  const again = await completeReturn({ requestId: REQ, refundCents: 800, note: "", actor: "Matt" }, deps);
  assert.equal(again.ok, false);
});

test("a full refund on a return marks the order returned", async () => {
  seed({ fulfillment: "return_requested", brands: ["delivered", "delivered"] });
  db.__push("order_requests", { id: REQ, order_id: ORDER, kind: "return", status: "requested" });
  const deps = { refund: async (input) => { db.__push("order_refunds", { id: "rf", order_id: ORDER, amount: (input.amountCents / 100).toFixed(2), stripe_refund_id: "re_y" }); return { ok: true, refundCents: input.amountCents, stripeRefundId: "re_y" }; }, email: async () => ({ sent: true, id: "e" }) };
  assert.equal((await completeReturn({ requestId: REQ, refundCents: 12800, note: "", actor: "Matt" }, deps)).ok, true);
  assert.equal(order().fulfillment_status, "returned");
});

test("declining a return puts the order back where its brand orders say it is", async () => {
  seed({ fulfillment: "return_requested", brands: ["delivered", "delivered"] });
  db.__push("order_requests", { id: REQ, order_id: ORDER, kind: "return", status: "requested" });
  const result = await declineRequest({ requestId: REQ, note: "Worn", actor: "Matt" });
  assert.equal(result.ok, true);
  assert.equal(db.__rows("order_requests")[0].status, "declined");
  assert.equal(order().fulfillment_status, "delivered");
  assert.equal((await declineRequest({ requestId: REQ, note: "", actor: "Matt" })).ok, false);
});

test("the internal note is saved on the order and logged without its text", async () => {
  assert.equal((await saveInternalNote({ orderId: ORDER, note: "Customer emailed about size", actor: "Matt" })).ok, true);
  assert.equal(order().internal_note, "Customer emailed about size");
  assert.equal(JSON.stringify(db.__rows("order_events")).includes("emailed about size"), false);
});

test("syncing never touches an unpaid order", async () => {
  seed({ fulfillment: "awaiting_payment", brands: ["awaiting_payment"] });
  assert.equal(await syncOrderFulfillment(ORDER), "awaiting_payment");
});

const noEmail = async () => ({ sent: false, reason: "not_configured" });

test("cannot get one brand's item: cancels that part, refunds its items and delivery, the rest carries on", async () => {
  seed({ brands: ["queued", "queued"] });
  const calls = [];
  const emails = [];
  const result = await cancelBrandOrder({ brandOrderId: B1, reason: "Sold out", actor: "Matt" }, { refund: okRefund(calls), email: async (kind, ctx) => { emails.push([kind, ctx.refundCents]); return { sent: true }; } });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].amountCents, 5400, "brand items 50.00 plus its delivery 4.00");
  assert.equal(calls[0].key, `brand-cancel-${B1}`);
  assert.equal(brand(B1).status, "cancelled");
  assert.equal(brand(B2).status, "queued");
  assert.notEqual(order().fulfillment_status, "cancelled");
  assert.deepEqual(emails, [["refunded", 5400]]);
  assert.ok(events().includes("brand_cancelled"));
});

test("cancelling the last live brand part cancels the whole order", async () => {
  seed({ brands: ["cancelled", "queued"] });
  const result = await cancelBrandOrder({ brandOrderId: B2, reason: "", actor: "Matt" }, { refund: okRefund(), email: noEmail });
  assert.equal(result.ok, true);
  assert.equal(order().fulfillment_status, "cancelled");
});

test("a failed refund puts the brand order back", async () => {
  seed({ brands: ["queued", "placed"] });
  const result = await cancelBrandOrder({ brandOrderId: B2, reason: "x", actor: "Matt" }, { refund: badRefund, email: noEmail });
  assert.equal(result.ok, false);
  assert.equal(brand(B2).status, "placed");
});

test("a shipped part cannot be cancelled this way, and a refund never goes past what is left", async () => {
  seed({ brands: ["shipped", "queued"] });
  assert.equal((await cancelBrandOrder({ brandOrderId: B1, reason: "x", actor: "Matt" }, { refund: okRefund(), email: noEmail })).ok, false);
  db.__push("order_refunds", { id: "r1", order_id: ORDER, amount: "125.00", stripe_refund_id: "re_x" });
  const calls = [];
  const result = await cancelBrandOrder({ brandOrderId: B2, reason: "x", actor: "Matt" }, { refund: okRefund(calls), email: noEmail });
  assert.equal(result.ok, true);
  assert.equal(calls[0].amountCents, 300, "only the 3.00 still refundable");
});
test("a delay note emails the buyer, is logged, and needs a message", async () => {
  const sent = [];
  const email = async (kind, ctx) => { sent.push({ kind, message: ctx.message }); return { sent: true, id: "e1" }; };
  assert.equal((await sendDelayNote({ orderId: ORDER, message: "   ", actor: "Matt" }, { email })).ok, false);
  const result = await sendDelayNote({ orderId: ORDER, message: "Restocking, about two weeks.", actor: "Matt" }, { email });
  assert.equal(result.ok, true);
  assert.deepEqual(sent, [{ kind: "delayed", message: "Restocking, about two weeks." }]);
  assert.ok(events().includes("delay_note_sent"));
});

test("a delay note is refused on a finished order, and says so when no email could be sent", async () => {
  const email = async () => ({ sent: false, reason: "not_configured" });
  seed({ fulfillment: "cancelled", brands: ["cancelled", "cancelled"] });
  assert.equal((await sendDelayNote({ orderId: ORDER, message: "Late", actor: "Matt" }, { email })).ok, false);
  seed();
  const result = await sendDelayNote({ orderId: ORDER, message: "Late", actor: "Matt" }, { email });
  assert.equal(result.ok, true);
  assert.match(result.message, /not sent/);
});
test("non-live and inconsistent orders cannot change production fulfillment through admin actions", async () => {
  for (const flags of [{ is_test: true, stripe_livemode: false }, { is_test: false, stripe_livemode: false }, { is_test: true, stripe_livemode: true }, { is_test: null, stripe_livemode: null }]) {
    seed();
    db.__update("orders", row => row.id === ORDER, flags);
    db.__push("order_requests", { id: REQ, order_id: ORDER, kind: "return", status: "requested" });
    const before = JSON.stringify([order(), brand(B1), brand(B2), db.__rows("order_requests"), events()]);
    let externalCalls = 0;
    const deps = { refund: async () => { externalCalls++; throw Error("refund forbidden"); }, email: async () => { externalCalls++; throw Error("email forbidden"); } };
    const blocked = [
      await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" }),
      await saveBrandTracking({ brandOrderId: B1, trackingNumber: "x", actor: "Matt" }),
      await markBrandOrderDelivered({ brandOrderId: B1, actor: "Matt" }),
      await flagBrandOrder({ brandOrderId: B1, note: "x", actor: "Matt" }),
      await clearBrandOrderFlag({ brandOrderId: B1, actor: "Matt" }),
      await cancelPaidOrder({ orderId: ORDER, reason: "x", actor: "Matt" }, deps),
      await cancelBrandOrder({ brandOrderId: B1, reason: "x", actor: "Matt" }, deps),
      await refundAmount({ orderId: ORDER, amountCents: 1, reason: "x", actor: "Matt" }, deps),
      await declineRequest({ requestId: REQ, note: "x", actor: "Matt" }),
      await completeReturn({ requestId: REQ, refundCents: 1, note: "x", actor: "Matt" }, deps),
      await sendDelayNote({ orderId: ORDER, message: "x", actor: "Matt" }, deps),
    ];
    assert.ok(blocked.every(result => !result.ok));
    assert.equal(JSON.stringify([order(), brand(B1), brand(B2), db.__rows("order_requests"), events()]), before);
    assert.equal(externalCalls, 0);
    assert.equal((await saveInternalNote({ orderId: ORDER, note: "Test note", actor: "Matt" })).ok, true);
  }
});

test("staging can simulate strictly consistent test orders, never live orders", async () => {
  process.env.STREET_ENV = "staging";
  try {
    assert.equal((await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" })).ok, false);
    db.__update("orders", row => row.id === ORDER, { is_test: true, stripe_livemode: false });
    assert.equal((await markBrandOrderPlaced({ brandOrderId: B1, actualCostCents: null, actor: "Matt" })).ok, true);
    assert.equal(brand(B1).status, "placed");
  } finally { process.env.STREET_ENV = "production"; }
});
