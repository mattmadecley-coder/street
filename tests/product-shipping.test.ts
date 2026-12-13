// @ts-nocheck -- run with `npm test`. Per-item "how this ships" rule set by an admin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProductShippingForm, productShippingColumns } from "../lib/admin-commerce.ts";
import { manualFulfillment } from "../lib/fulfillment.ts";
import { fulfillmentFor, shipsLine } from "../lib/checkout-quote.ts";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

test("automatic releases the hand-set rule and nothing else", () => {
  const parsed = parseProductShippingForm(form({ shipMode: "auto" }));
  assert.ok(parsed.ok);
  assert.deepEqual(productShippingColumns(parsed.value), { ship_manual_override: false });
});

test("a pre-order with a window is saved as a hand-set rule", () => {
  const parsed = parseProductShippingForm(form({ shipMode: "preorder", shipDaysMin: "20", shipDaysMax: "30", shipNote: "  Ships   late January " }));
  assert.ok(parsed.ok);
  const columns = productShippingColumns(parsed.value);
  assert.equal(columns.fulfillment_type, "preorder");
  assert.equal(columns.ship_days_min, 20);
  assert.equal(columns.ship_days_max, 30);
  assert.equal(columns.ship_note, "Ships late January");
  assert.equal(columns.ship_manual_override, true);
});

test("one number alone means exactly that many days", () => {
  const parsed = parseProductShippingForm(form({ shipMode: "made_to_order", shipDaysMax: "15" }));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.daysMin, 15);
  assert.equal(parsed.value.daysMax, 15);
});

test("bad days, a reversed window and an unknown choice are refused", () => {
  assert.equal(parseProductShippingForm(form({ shipMode: "preorder", shipDaysMin: "abc" })).ok, false);
  assert.equal(parseProductShippingForm(form({ shipMode: "preorder", shipDaysMin: "30", shipDaysMax: "20" })).ok, false);
  assert.equal(parseProductShippingForm(form({ shipMode: "preorder", shipDaysMax: "400" })).ok, false);
  assert.equal(parseProductShippingForm(form({ shipMode: "sold_out" })).ok, false);
  assert.equal(parseProductShippingForm(form({ shipMode: "in_stock", shipNote: "x".repeat(201) })).ok, false);
});

test("an item with no hand-set rule follows the automatic reading", () => {
  assert.equal(manualFulfillment({ ship_manual_override: false, fulfillment_type: "preorder" }), null);
  assert.equal(manualFulfillment({}), null);
  assert.equal(manualFulfillment({ ship_manual_override: true, fulfillment_type: "sold_out" }), null);
});

test("a hand-set pre-order shows the buyer's note first, then the window, then a plain fallback", () => {
  const withNote = manualFulfillment({ ship_manual_override: true, fulfillment_type: "preorder", ship_days_min: 20, ship_days_max: 30, ship_note: "Ships late January" });
  assert.equal(withNote.note, "Ships late January");
  const withWindow = manualFulfillment({ ship_manual_override: true, fulfillment_type: "preorder", ship_days_min: 20, ship_days_max: 30 });
  assert.equal(withWindow.note, "Ships in 4-6 weeks");
  const bare = manualFulfillment({ ship_manual_override: true, fulfillment_type: "made_to_order" });
  assert.match(bare.note, /Made to order/);
  const ready = manualFulfillment({ ship_manual_override: true, fulfillment_type: "in_stock" });
  assert.equal(ready.note, null);
});

test("checkout treats a hand-set pre-order as a pre-order, whatever the brand's text says", () => {
  const product = {
    title: "Plain hoodie", tags: [], description: "In stock and ships now.",
    stored: { type: "preorder", shipDaysMin: 20, shipDaysMax: 30, note: null, manual: true },
    brand: { shipDaysMin: 3, shipDaysMax: 5 },
  };
  const fulfillment = fulfillmentFor(product, true);
  assert.equal(fulfillment.type, "preorder");
  assert.equal(shipsLine(fulfillment), "Pre-order: ships in 4-6 weeks");
});
