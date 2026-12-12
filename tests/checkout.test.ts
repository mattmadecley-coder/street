import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { buildCheckoutPlan, buildSessionParams, type VariantRecord } from "@/lib/checkout-plan";
import { verifyStripeSignature } from "@/lib/stripe-api";
import { handleStripeEvent } from "@/lib/stripe-webhook";
import type { ShippingQuote } from "@/lib/shipping-quote";

const brand = { slug: "seventy-four-uniform", name: "Seventy Four Uniform", store_url: "https://www.seventyfouruniform.com" };
const rec = (id: string, price: number, extra: Partial<VariantRecord["products"]> = {}, available = true): VariantRecord => ({
  external_id: id, title: "S", price, available,
  products: { id: "p-" + id, handle: "war-box", title: "War Box", description: "", tags: [], source_url: "https://www.seventyfouruniform.com/products/war-box", brands: brand, ...extra },
});
const ok = (priceCents: number): ShippingQuote => ({ status: "ok", source: "brand_rates", cachedAt: 0, options: [{ code: "Standard", name: "Standard", priceCents, transitDaysMin: 5, transitDaysMax: 8 }] });
const cart = [{ brandSlug: brand.slug, variantId: "1", quantity: 2 }];

test("plan prices from the database with 20% markup and adds the brand's shipping", () => {
  const result = buildCheckoutPlan(cart, [rec("1", 140)], { [brand.slug]: ok(800) }, { acknowledgedPreorder: false, pct: 20 });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.plan.subtotalCents, 2 * 16800);
  assert.equal(result.plan.brands[0].brandSubtotalCents, 2 * 14000);
  assert.equal(result.plan.shippingCents, 800);
});

test("refuses sold out, unknown, bad quantity and unpriced shipping instead of guessing", () => {
  const codes = (c: typeof cart, r: VariantRecord[], q: Record<string, ShippingQuote>) => { const x = buildCheckoutPlan(c, r, q, { acknowledgedPreorder: true }); return x.ok ? [] : x.errors.map((e) => e.code); };
  assert.deepEqual(codes(cart, [rec("1", 140, {}, false)], { [brand.slug]: ok(800) }), ["sold_out"]);
  assert.deepEqual(codes(cart, [], {}), ["variant_not_found"]);
  assert.deepEqual(codes([{ ...cart[0], quantity: 0 }], [rec("1", 140)], { [brand.slug]: ok(800) }), ["bad_quantity"]);
  assert.deepEqual(codes(cart, [rec("1", 140)], { [brand.slug]: { status: "unavailable", reason: "x" } }), ["shipping_unavailable"]);
  assert.deepEqual(codes([], [], {}), ["empty_cart"]);
});

test("pre-order items need the shopper's acknowledgement", () => {
  const pre = rec("1", 140, { title: "War Box (PRE-ORDER)", description: "Ships in 4 weeks." });
  const blocked = buildCheckoutPlan(cart, [pre], { [brand.slug]: ok(800) }, { acknowledgedPreorder: false });
  assert.ok(!blocked.ok && blocked.errors.some((e) => e.code === "preorder_not_acknowledged"));
  assert.ok(buildCheckoutPlan(cart, [pre], { [brand.slug]: ok(800) }, { acknowledgedPreorder: true }).ok);
});

test("session params charge the Street price per item and one shipping line per brand, never client prices", () => {
  const r = buildCheckoutPlan(cart, [rec("1", 110)], { [brand.slug]: ok(800) }, { acknowledgedPreorder: false, pct: 20 });
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = buildSessionParams(r.plan, { orderId: "o1", email: "a@b.co", siteUrl: "https://staging.streetdotcom.com", automaticTax: false });
  assert.equal(p["line_items[0][price_data][unit_amount]"], "13200");
  assert.equal(p["line_items[0][quantity]"], "2");
  assert.equal(p["line_items[1][price_data][unit_amount]"], "800");
  assert.equal(p["client_reference_id"], "o1");
  assert.equal(p["automatic_tax[enabled]"], undefined);
  assert.equal(p.ui_mode, "embedded_page");
  assert.match(p.return_url, /^https:\/\/staging\.streetdotcom\.com\/checkout\/success\?session_id=\{CHECKOUT_SESSION_ID\}$/);
  assert.equal(p.cancel_url, undefined);
  assert.equal(p.success_url, undefined);
});

test("stripe signature: accepts a valid one, rejects wrong secret, tampered body and stale timestamps", () => {
  const body = '{"id":"evt_1"}';
  const sign = (secret: string, t: number, b = body) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${b}`).digest("hex")}`;
  assert.equal(verifyStripeSignature(body, sign("whsec_a", 1000), "whsec_a", 1100), true);
  assert.equal(verifyStripeSignature(body, sign("whsec_b", 1000), "whsec_a", 1100), false);
  assert.equal(verifyStripeSignature(body + " ", sign("whsec_a", 1000), "whsec_a", 1100), false);
  assert.equal(verifyStripeSignature(body, sign("whsec_a", 1000), "whsec_a", 5000), false);
  assert.equal(verifyStripeSignature(body, null, "whsec_a", 1100), false);
});

test("a paid event queues the brand orders once; a replay changes nothing; expiry cancels", async () => {
  const id = "0b5b6a8e-1c2d-4e3f-9a4b-5c6d7e8f9a0b";
  const calls: string[] = [];
  let pending = true;
  const db = { patch: async (path: string) => { calls.push(path); if (path.startsWith("orders?") && path.endsWith("status=eq.pending")) { const was = pending; pending = false; return was ? [{}] : []; } return [{}]; } };
  const paid = { id: "evt_1", type: "checkout.session.completed", data: { object: { client_reference_id: id, payment_status: "paid", payment_intent: "pi_1", amount_total: 34400, livemode: false, total_details: { amount_tax: 0 } } } };
  assert.equal(await handleStripeEvent(paid, db), "paid");
  assert.equal(calls.filter((c) => c.startsWith("brand_orders")).length, 1);
  assert.equal(await handleStripeEvent(paid, db), "paid");
  assert.equal(calls.filter((c) => c.startsWith("brand_orders")).length, 1, "replay must not re-queue");
  assert.equal(await handleStripeEvent({ ...paid, data: { object: { ...paid.data.object, payment_status: "unpaid" } } }, db), "ignored");
  assert.equal(await handleStripeEvent({ ...paid, type: "checkout.session.expired" }, db), "cancelled");
  assert.equal(await handleStripeEvent({ ...paid, data: { object: { client_reference_id: "nope" } } }, db), "ignored");
});
