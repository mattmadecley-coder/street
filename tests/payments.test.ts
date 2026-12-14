// @ts-nocheck -- run with `npm test`. Payments with Stripe's API stubbed out and the in-memory database.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { finishQuote, planCart } from "../lib/checkout-quote.ts";
import { attachPaymentIntent, createPendingOrder, getOrderById, markOrderPaid } from "../lib/orders.ts";
import { createPaymentIntent, recordRefund, refundOrder, settlePayment } from "../lib/payments.ts";
import { clearCommerceSettingsCache, getCommerceSettings } from "../lib/commerce-settings.ts";

const TABLES = ["orders", "order_items", "brand_orders", "order_events", "customers", "order_refunds", "commerce_settings"];
const ENV = ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "RESEND_API_KEY", "NEXT_PUBLIC_SITE_URL"];
const savedEnv = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
const realFetch = globalThis.fetch;
let calls: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
let respond: (url: string, method: string) => { status?: number; json: unknown };
let counter = 10000;

beforeEach(() => {
  db.__reset();
  for (const name of TABLES) db.__table(name);
  counter = 10000;
  db.__rpc("next_order_number", () => `ST-${++counter}`);
  clearCommerceSettingsCache();
  process.env.STRIPE_SECRET_KEY = "sk_test_abc";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_abc";
  delete process.env.RESEND_API_KEY;
  calls = [];
  respond = () => ({ status: 404, json: { error: { message: "unexpected call" } } });
  globalThis.fetch = (async (url: string, init: any = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: String(init.body ?? ""), headers: init.headers ?? {} });
    const { status = 200, json } = respond(String(url), init.method ?? "GET");
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const P1 = "11111111-1111-4111-8111-111111111111";
const product = {
  id: P1, handle: "tee", title: "Tee", description: "", tags: [], sourceUrl: "https://alpha.example/products/tee", image: null, price: 50, streetPrice: 60,
  stockStatus: "in_stock", active: true, hidden: false, deleted: false, stored: { type: null, shipDaysMin: null, shipDaysMax: null, note: null, manual: false },
  brand: { slug: "alpha", name: "Alpha", storeUrl: "https://alpha.example", active: true, resaleEnabled: true, shipCountries: null, flatRateCents: null, flatRateName: null, shipDaysMin: null, shipDaysMax: null },
  variants: [],
};
const shipTo = { name: "Ada Lovelace", phone: "", line1: "1 Main St", line2: "", city: "Atlanta", state: "GA", postalCode: "30303", country: "US" };

async function newOrder() {
  const plan = planCart([{ productId: P1, quantity: 2, note: "" }], [product], "US");
  const quote = finishQuote(plan, { alpha: { name: "Standard", cents: 800, source: "flat", daysMin: 3, daysMax: 5 } }, "US");
  return createPendingOrder({ quote, email: "ada@example.com", shipTo, note: "", preorderAcknowledged: false, dutiesAcknowledged: false, livemode: false, markupPct: 20 });
}
const ORDER_TOTAL = 13214;
const intent = (id: string, status: string, extra = {}) => ({ id, object: "payment_intent", status, amount: ORDER_TOTAL, amount_received: status === "succeeded" ? ORDER_TOTAL : 0, currency: "usd", livemode: false, latest_charge: { id: "ch_1", balance_transaction: { fee: 420 } }, ...extra });
const form = (body: string) => Object.fromEntries(new URLSearchParams(body));

test("the card payment is for the order's own total, tied to the order, and safe to retry", async () => {
  const created = await newOrder();
  respond = () => ({ json: intent("pi_1", "requires_payment_method", { client_secret: "pi_1_secret" }) });
  await createPaymentIntent({ id: created.orderId, orderNumber: created.orderNumber, totalCents: ORDER_TOTAL, email: "ada@example.com", shipTo, itemCount: 2 });
  const [call] = calls;
  assert.match(call.url, /\/v1\/payment_intents$/);
  assert.equal(call.method, "POST");
  const sent = form(call.body);
  assert.equal(sent.amount, String(ORDER_TOTAL));
  assert.equal(sent.currency, "usd");
  assert.equal(sent["metadata[order_id]"], created.orderId);
  assert.equal(sent["metadata[order_number]"], created.orderNumber);
  assert.equal(sent.receipt_email, "ada@example.com");
  assert.equal(call.headers["Idempotency-Key"], `pi-${created.orderId}`);
  assert.equal((await getOrderById(created.orderId)).stripe_payment_intent_id, "pi_1");
});

test("a payment Stripe says succeeded marks the order paid once and never sends the confirmation twice", async () => {
  const created = await newOrder();
  await attachPaymentIntent(created.orderId, "pi_2");
  respond = () => ({ json: intent("pi_2", "succeeded") });
  const first = await settlePayment("pi_2");
  assert.equal(first.state, "paid");
  assert.equal(first.newlyPaid, true);
  const stored = await getOrderById(created.orderId);
  assert.equal(stored.status, "paid");
  assert.equal(stored.fulfillment_status, "queued");
  const second = await settlePayment("pi_2");
  assert.equal(second.state, "paid");
  assert.equal(second.newlyPaid, false);
  const confirmations = db.__rows("order_events").filter((e) => e.kind === "email_sent" || e.kind === "email_not_sent");
  assert.equal(confirmations.length, 1, "one confirmation attempt for the first payment only");
  assert.equal(db.__rows("customers").length, 1, "the buyer gets an account on first payment");
});

test("a payment that is still working leaves the order unpaid", async () => {
  const created = await newOrder();
  await attachPaymentIntent(created.orderId, "pi_3");
  for (const status of ["processing", "requires_action", "requires_confirmation"]) {
    respond = () => ({ json: intent("pi_3", status) });
    assert.equal((await settlePayment("pi_3")).state, "processing", status);
  }
  assert.equal((await getOrderById(created.orderId)).status, "pending");
});

test("a cancelled payment cancels the unpaid order; a declined one reports Stripe's reason and keeps it open", async () => {
  const cancelled = await newOrder();
  await attachPaymentIntent(cancelled.orderId, "pi_4");
  respond = () => ({ json: intent("pi_4", "canceled") });
  const result = await settlePayment("pi_4");
  assert.equal(result.state, "failed");
  assert.equal((await getOrderById(cancelled.orderId)).status, "cancelled");

  const declined = await newOrder();
  await attachPaymentIntent(declined.orderId, "pi_5");
  respond = () => ({ json: intent("pi_5", "requires_payment_method", { last_payment_error: { message: "Your card was declined." } }) });
  const failed = await settlePayment("pi_5");
  assert.equal(failed.state, "failed");
  assert.equal(failed.message, "Your card was declined.");
  assert.equal((await getOrderById(declined.orderId)).status, "pending");
});

test("a payment id we have no order for is ignored without calling Stripe", async () => {
  const result = await settlePayment("pi_unknown");
  assert.equal(result.state, "unknown");
  assert.equal(calls.length, 0);
});

async function paidOrder() {
  const created = await newOrder();
  await attachPaymentIntent(created.orderId, "pi_9");
  await markOrderPaid(await getOrderById(created.orderId), { amountReceived: ORDER_TOTAL, livemode: false });
  return created;
}

test("a partial refund goes to the card, is written down, and the same request is not paid out twice", async () => {
  const created = await paidOrder();
  respond = () => ({ json: { id: "re_1", amount: 3000, status: "succeeded" } });
  const result = await refundOrder({ orderId: created.orderId, amountCents: 3000, reason: "Size exchange", actor: "admin", key: "k1" });
  assert.deepEqual(result, { ok: true, refundCents: 3000, stripeRefundId: "re_1" });
  const [call] = calls;
  assert.match(call.url, /\/v1\/refunds$/);
  assert.equal(form(call.body).payment_intent, "pi_9");
  assert.equal(form(call.body).amount, "3000");
  assert.equal(call.headers["Idempotency-Key"], `refund-${created.orderId}-k1`);
  assert.equal(db.__rows("order_refunds").length, 1);
  assert.equal(db.__rows("order_refunds")[0].amount, 30);
  assert.equal(await recordRefund(created.orderId, "re_1", 3000, "again", "webhook"), false, "the webhook reporting the same refund adds nothing");
  assert.equal(db.__rows("order_refunds").length, 1);
});

test("you cannot refund more than is left, or refund an order that was never paid", async () => {
  const created = await paidOrder();
  respond = () => ({ json: { id: "re_2", amount: 10000, status: "succeeded" } });
  assert.equal((await refundOrder({ orderId: created.orderId, amountCents: 10000, reason: "", actor: "admin", key: "a" })).ok, true);
  const tooMuch = await refundOrder({ orderId: created.orderId, amountCents: 4000, reason: "", actor: "admin", key: "b" });
  assert.equal(tooMuch.ok, false);
  assert.match(tooMuch.message, /up to \$32\.14/);
  assert.equal((await refundOrder({ orderId: created.orderId, amountCents: 0, reason: "", actor: "admin", key: "c" })).ok, false);

  const unpaid = await newOrder();
  const callsBefore = calls.length;
  const refused = await refundOrder({ orderId: unpaid.orderId, amountCents: 100, reason: "", actor: "admin", key: "d" });
  assert.equal(refused.ok, false);
  assert.equal(calls.length, callsBefore, "Stripe is not asked");
});

test("when Stripe refuses a refund nothing is recorded and the reason is passed on", async () => {
  const created = await paidOrder();
  respond = () => ({ status: 400, json: { error: { message: "Charge has already been refunded." } } });
  const result = await refundOrder({ orderId: created.orderId, amountCents: 1000, reason: "", actor: "admin", key: "e" });
  assert.equal(result.ok, false);
  assert.equal(result.message, "Charge has already been refunded.");
  assert.equal(db.__rows("order_refunds").length, 0);
});

test("payments stop with a clear message when Stripe keys are missing", async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const created = await newOrder();
  await assert.rejects(() => createPaymentIntent({ id: created.orderId, orderNumber: created.orderNumber, totalCents: ORDER_TOTAL, email: "ada@example.com", shipTo, itemCount: 2 }), /not configured/i);
  assert.equal(calls.length, 0);
});

test("store settings: unreadable settings keep checkout closed, but Next's 'render this page live' signal is never swallowed", async () => {
  db.__fail("commerce_settings", new Error("connection refused"));
  const unreadable = await getCommerceSettings({ fresh: true });
  assert.equal(unreadable.checkoutEnabled, false, "when the settings cannot be read, selling stays closed");

  clearCommerceSettingsCache();
  const dynamic = Object.assign(new Error("Dynamic server usage"), { digest: "DYNAMIC_SERVER_USAGE" });
  db.__fail("commerce_settings", dynamic);
  await assert.rejects(() => getCommerceSettings({ fresh: true }), (error) => error === dynamic);

  db.__fail("commerce_settings", null);
  assert.equal((await getCommerceSettings({ fresh: true })).checkoutEnabled, true, "readable again once the database answers");
});
