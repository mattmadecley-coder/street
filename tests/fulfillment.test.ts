import assert from "node:assert/strict";
import test from "node:test";
import { extractFulfillment, parseShipWindow } from "@/lib/fulfillment";

test("parses ranges and singles, converting weeks to business days", () => {
  assert.deepEqual(parseShipWindow("Please allow 3-4 weeks for shipping."), { min: 15, max: 20 });
  assert.deepEqual(parseShipWindow("Orders ship within 2-5 business days."), { min: 2, max: 5 });
  assert.deepEqual(parseShipWindow("Ships in 6 weeks"), { min: 30, max: 30 });
  assert.equal(parseShipWindow("Our hoodie is 3-4 sizes bigger than normal."), null);
  assert.equal(parseShipWindow("Made in 100% cotton, 12 oz."), null);
});

test("pre-order with a stated window", () => {
  const info = extractFulfillment({ title: "Box Tee (PRE-ORDER)", description: "Pre-order closes Friday. Ships in 3-4 weeks.", variantAvailability: [true, true] });
  assert.equal(info.type, "preorder");
  assert.equal(info.shipDaysMin, 15);
  assert.equal(info.shipDaysMax, 20);
  assert.equal(info.note, "Ships in 3-4 weeks");
  assert.equal(info.source, "title");
  assert.equal(info.needsReview, false);
});

test("pre-order with no timing is flagged for review and never gets an invented date", () => {
  const info = extractFulfillment({ title: "Jacket", tags: ["preorder"], variantAvailability: [true] });
  assert.equal(info.type, "preorder");
  assert.equal(info.shipDaysMax, null);
  assert.equal(info.note, "Pre-order — ship date not confirmed");
  assert.equal(info.needsReview, true);
});

test("a month-based ship date is kept as the brand's own words", () => {
  const info = extractFulfillment({ title: "Hoodie", tags: ["pre-order"], description: "Ships late January." });
  assert.equal(info.type, "preorder");
  assert.equal(info.shipDateText, "late January");
  assert.equal(info.note, "Ships late January");
  assert.equal(info.needsReview, false);
});

test("made to order", () => {
  const info = extractFulfillment({ title: "Custom Varsity", description: "Made to order. Allow 6-8 weeks for production." });
  assert.equal(info.type, "made_to_order");
  assert.equal(info.note, "Ships in 6-8 weeks");
});

test("made-to-order text overrides a stale generated pre-order tag", () => {
  const info = extractFulfillment({ title: "Metallic Silver Asymmetric Alligator", tags: ["pre-order"], description: "Made to order. Ships within 7 days.", variantAvailability: [true] });
  assert.equal(info.type, "made_to_order");
  assert.equal(info.shipDaysMin, 7);
  assert.equal(info.shipDaysMax, 7);
});

test("in stock falls back to the brand policy window, sold out stays sold out", () => {
  const inStock = extractFulfillment({ title: "Cap", variantAvailability: [true, false], policyText: "Orders are processed and ship within 1-3 business days. Returns accepted for 30 days." });
  assert.equal(inStock.type, "in_stock");
  assert.equal(inStock.source, "policy_page");
  assert.equal(inStock.note, "Ships in 1-3 business days");
  assert.equal(inStock.confidence, "medium");
  const sold = extractFulfillment({ title: "Cap", variantAvailability: [false, false] });
  assert.equal(sold.type, "sold_out");
});

test("a product's own statement beats the brand policy, and nothing known stays unknown", () => {
  const own = extractFulfillment({ title: "Tee", description: "Ships in 1 week.", variantAvailability: [true], policyText: "We ship within 10 business days." });
  assert.equal(own.shipDaysMax, 5);
  assert.equal(own.source, "description");
  const none = extractFulfillment({ title: "Tee" });
  assert.equal(none.type, "unknown");
  assert.equal(none.note, null);
  assert.equal(none.confidence, "low");
});
