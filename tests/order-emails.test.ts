// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { esc, money, renderOrderEmail, sendEmail } from "../lib/order-emails.ts";

const saved = process.env.RESEND_API_KEY;
afterEach(() => {
  if (saved === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = saved;
});

const order = {
  id: "o1", external_id: "ST-10001", order_number: "ST-10001", email: "ada@example.com", status: "paid", fulfillment_status: "queued",
  placed_at: "2026-12-12T00:00:00Z", paid_at: "2026-12-12T00:01:00Z", subtotal_cents: 12000, shipping_cents: 800, tax_cents: 0, total_cents: 12800,
  customer_note: null, stripe_payment_intent_id: "pi_1", stripe_livemode: false, access_token: "tok_abc", customer_id: null, is_test: true,
  ship_to: { name: "Ada <b>L</b>", phone: "", line1: "1 Main St", line2: "", city: "Atlanta", state: "GA", postalCode: "30303", country: "US" },
};
const item = (over = {}) => ({ id: "i1", product_id: "p1", product_slug: "alpha--tee", title: "Tee", brand_slug: "alpha", variant_label: "M", quantity: 2, unit_price: 60, street_price_cents: 6000, brand_price_cents: 5000, image_url: null, source_url: null, fulfillment_type: "in_stock", ship_note: null, customer_note: null, variant_external_id: "1", ...over });
const ctx = (over = {}) => ({ order, items: [item()], siteUrl: "https://streetdotcom.com", supportEmail: "help@streetdotcom.com", returnDays: 30, ...over });

test("money is shown as dollars and cents", () => {
  assert.equal(money(12800), "$128.00");
  assert.equal(money(0), "$0.00");
  assert.equal(money(null), "$0.00");
  assert.equal(money(123456), "$1,234.56");
});

test("the confirmation names the order, links to it with its private token and never shows brand costs", () => {
  const { subject, html, text } = renderOrderEmail("confirmed", ctx());
  assert.equal(subject, "Order ST-10001 confirmed");
  assert.ok(html.includes("ST-10001"));
  assert.ok(html.includes("https://streetdotcom.com/orders/ST-10001?t=tok_abc"));
  assert.ok(html.includes("$128.00"));
  assert.ok(text.includes("https://streetdotcom.com/orders/ST-10001?t=tok_abc"));
  assert.ok(!html.includes("50.00") && !html.includes("5000"), "the brand's price stays private");
});

test("text from shoppers and brands cannot inject HTML into an email", () => {
  const { html } = renderOrderEmail("confirmed", ctx({ items: [item({ title: "<script>alert(1)</script>", variant_label: '"><img src=x>' })] }));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(!html.includes("<img src=x>"));
  assert.ok(!html.includes("<b>L</b>"), "the address is escaped too");
  assert.equal(esc(`<a href="x">&</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
});

test("pre-order items and orders outside the US get the right reminders", () => {
  const preorder = renderOrderEmail("confirmed", ctx({ items: [item({ fulfillment_type: "preorder" })] })).html;
  assert.match(preorder, /pre-order or made to order/);
  assert.match(preorder, /cancel any time before it ships/);
  const abroad = renderOrderEmail("confirmed", ctx({ order: { ...order, ship_to: { ...order.ship_to, country: "GB" } } })).html;
  assert.match(abroad, /import duties/);
  const plain = renderOrderEmail("confirmed", ctx()).html;
  assert.doesNotMatch(plain, /import duties/);
  assert.doesNotMatch(plain, /pre-order or made to order/);
});

test("the shipped email carries the tracking number and link", () => {
  const shipped = { id: "b1", order_id: "o1", brand_slug: "alpha", status: "shipped", brand_subtotal_cents: 10000, brand_shipping_cents: 800, shipping_option_name: null, actual_cost_cents: null, brand_order_number: null, tracking_number: "1Z999", tracking_carrier: "UPS", tracking_url: "https://track.example/1Z999", placed_at: null, shipped_at: null, delivered_at: null, placed_by: null, note: null };
  const { subject, html, text } = renderOrderEmail("shipped", ctx({ shipped }));
  assert.equal(subject, "Your order ST-10001 has shipped");
  assert.ok(html.includes("1Z999") && html.includes("https://track.example/1Z999"));
  assert.ok(text.includes("1Z999"));
});

test("refund and cancel emails say how much is coming back", () => {
  const cancelled = renderOrderEmail("cancelled", ctx({ refundCents: 12800 }));
  assert.match(cancelled.html, /\$128\.00/);
  assert.match(cancelled.subject, /cancelled/);
});

test("with no email service set up nothing is sent and nothing breaks", async () => {
  delete process.env.RESEND_API_KEY;
  assert.deepEqual(await sendEmail({ to: "a@b.com", subject: "s", html: "h", text: "t" }), { sent: false, reason: "not_configured" });
});

test("sending uses the email service once, with an idempotency key so retries do not duplicate", async () => {
  process.env.RESEND_API_KEY = "re_test";
  let seen;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };
  const result = await sendEmail({ to: "ada@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi", idempotencyKey: "order-1-confirmed", replyTo: "help@streetdotcom.com" }, fakeFetch);
  assert.deepEqual(result, { sent: true, id: "email_1" });
  assert.equal(seen.url, "https://api.resend.com/emails");
  assert.equal(seen.init.headers["Idempotency-Key"], "order-1-confirmed");
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.to, ["ada@example.com"]);
  assert.equal(body.reply_to, "help@streetdotcom.com");
});

test("a failed or crashed send is reported, never thrown", async () => {
  process.env.RESEND_API_KEY = "re_test";
  const refused = await sendEmail({ to: "a@b.com", subject: "s", html: "h", text: "t" }, async () => new Response(JSON.stringify({ message: "bad domain" }), { status: 403 }));
  assert.deepEqual(refused, { sent: false, reason: "failed", detail: "bad domain" });
  const crashed = await sendEmail({ to: "a@b.com", subject: "s", html: "h", text: "t" }, async () => { throw new Error("network down"); });
  assert.deepEqual(crashed, { sent: false, reason: "failed", detail: "network down" });
});
