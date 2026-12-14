// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { smsConsentText } from "../lib/email-popup-config.ts";

test("smsConsentText always carries STOP, HELP and the rates notice", () => {
  assert.match(smsConsentText(undefined), /STOP/);
  assert.match(smsConsentText(undefined), /HELP/);
  const old = smsConsentText("By adding your number you agree to get texts from Street.");
  assert.match(old, /Msg & data rates may apply\./);
  assert.match(old, /Reply STOP to cancel or HELP for help\./);
  const complete = "We text drops. Msg & data rates may apply. Reply STOP to cancel, HELP for help.";
  assert.equal(smsConsentText(complete), complete, "complete text is left alone");
});

import { adEventsFor, cleanMetaPixelId, cleanTikTokPixelId } from "../lib/ad-pixels.ts";

test("pixel ids are checked before use", () => {
  assert.equal(cleanMetaPixelId(" 123456789012345 "), "123456789012345");
  assert.equal(cleanMetaPixelId("abc"), null);
  assert.equal(cleanMetaPixelId(undefined), null);
  assert.equal(cleanTikTokPixelId("C1ABCDEFGHIJKLMN"), "C1ABCDEFGHIJKLMN");
  assert.equal(cleanTikTokPixelId("bad id!"), null);
});

test("street events become the right ad events", () => {
  assert.equal(adEventsFor("page_view", {})?.meta?.name, "PageView");
  const cart = adEventsFor("add_to_cart", { productId: "p1", price: 120 });
  assert.equal(cart?.meta?.name, "AddToCart");
  assert.equal(cart?.meta?.data?.value, 120);
  assert.equal(cart?.meta?.data?.currency, "USD");
  assert.equal(cart?.tiktok?.name, "AddToCart");
  assert.equal(adEventsFor("checkout_started", { price: 50 })?.tiktok?.name, "InitiateCheckout");
  assert.equal(adEventsFor("buy_now", { productId: "p1", price: 50 })?.meta?.name, "InitiateCheckout");
  assert.equal(adEventsFor("buy_now", { productId: "p1", price: 50 })?.meta?.data?.entry_point, "buy_now");
  const cartCheckout = adEventsFor("cart_checkout_click", { metadata: { subtotal: 125, items: 3 } });
  assert.equal(cartCheckout?.meta?.name, "InitiateCheckout");
  assert.equal(cartCheckout?.meta?.data?.value, 125);
  assert.equal(cartCheckout?.meta?.data?.entry_point, "cart");
  assert.equal(adEventsFor("product_impression", {}), null);
});

test("a purchase is sent once per order and never for test orders", () => {
  const real = adEventsFor("purchase", { price: 261.6, metadata: { orderNumber: "S-1001", items: 2, test: false, lineItems: [{ productId: "p1", quantity: 2, unitPrice: 130.8 }] } });
  assert.equal(real?.meta?.name, "Purchase");
  assert.equal(real?.meta?.eventId, "S-1001");
  assert.equal(real?.tiktok?.name, "CompletePayment");
  assert.equal(real?.meta?.data?.num_items, 2);
  assert.equal(real?.meta?.data?.order_id, "S-1001");
  assert.deepEqual(real?.meta?.data?.content_ids, ["p1"]);
  assert.equal(real?.meta?.data?.contents?.[0]?.quantity, 2);
  assert.equal(adEventsFor("purchase", { price: 10, metadata: { orderNumber: "S-1", test: true } }), null);
});
