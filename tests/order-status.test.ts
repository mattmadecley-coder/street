// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test from "node:test";
import { describeBrandOrder, describeOrder } from "../lib/order-status.ts";
import { supportAddress, DEFAULT_SUPPORT_EMAIL } from "../lib/store-info.ts";

const paid = (fulfillment_status = "queued") => ({ status: "paid", fulfillment_status });

test("an unpaid order says it is waiting for payment", () => {
  assert.equal(describeOrder({ status: "pending", fulfillment_status: "awaiting_payment" }, []).label, "Waiting for payment");
  assert.equal(describeOrder({ status: "cancelled", fulfillment_status: "cancelled" }, []).tone, "bad");
});

test("a paid order with nothing bought yet is getting ready", () => {
  assert.equal(describeOrder(paid(), []).label, "Getting ready");
  assert.equal(describeOrder(paid(), [{ status: "queued" }]).label, "Getting ready");
});

test("progress follows the brand orders", () => {
  assert.equal(describeOrder(paid(), [{ status: "placed" }]).label, "Ordered from the brand");
  assert.equal(describeOrder(paid(), [{ status: "shipped" }]).label, "Shipped");
  assert.equal(describeOrder(paid(), [{ status: "shipped" }, { status: "placed" }]).label, "Partly shipped");
  assert.equal(describeOrder(paid(), [{ status: "delivered" }, { status: "delivered" }]).label, "Delivered");
  assert.equal(describeOrder(paid(), [{ status: "delivered" }, { status: "shipped" }]).label, "Shipped");
});

test("cancelled, returned and problem orders override the brand steps", () => {
  assert.equal(describeOrder(paid("cancelled"), [{ status: "cancelled" }]).label, "Cancelled and refunded");
  assert.equal(describeOrder(paid("returned"), [{ status: "delivered" }]).label, "Returned and refunded");
  assert.equal(describeOrder(paid("return_requested"), [{ status: "delivered" }]).label, "Return requested");
  assert.equal(describeOrder(paid("needs_attention"), [{ status: "placed" }]).tone, "warn");
});

test("every brand-order status has a plain label, and unknown ones do not show raw codes", () => {
  for (const status of ["awaiting_payment", "queued", "placed", "shipped", "delivered", "cancelled"]) {
    assert.ok(!describeBrandOrder(status).label.includes("_"), status);
  }
  assert.equal(describeBrandOrder("needs_attention").label, "We are looking into it");
  assert.equal(describeBrandOrder("whatever").label, "We are looking into it");
});

test("the support address falls back to the public one until the setting is filled in", () => {
  assert.equal(supportAddress({ supportEmail: "" }), DEFAULT_SUPPORT_EMAIL);
  assert.equal(supportAddress({ supportEmail: "  " }), DEFAULT_SUPPORT_EMAIL);
  assert.equal(supportAddress({ supportEmail: "help@streetdotcom.com" }), "help@streetdotcom.com");
});
