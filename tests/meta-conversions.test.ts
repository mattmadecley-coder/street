// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { metaPurchaseEvent, sendMetaPurchase } from "../lib/meta-conversions.ts";

const order = {
  id: "00000000-0000-0000-0000-000000000001",
  order_number: "ST-1001",
  email: "Buyer@example.com",
  ship_to: { name: "Buyer", phone: "+1 (201) 555-0123" },
  total_cents: 13380,
  shipping_cents: 899,
  is_test: false,
};
const items = [{ product_id: "p1", product_slug: "cap", title: "Cap", quantity: 2, unit_price: "62.41" }];

test("Meta purchase payload hashes customer identifiers and carries commerce fields", () => {
  const event = metaPurchaseEvent({ order, items, siteUrl: "https://streetdotcom.com" });
  assert.equal(event.event_name, "Purchase");
  assert.equal(event.event_id, "ST-1001");
  assert.equal(event.custom_data.value, 133.8);
  assert.equal(event.custom_data.shipping_cost, 8.99);
  assert.equal(event.custom_data.num_items, 2);
  assert.match(event.user_data.em[0], /^[a-f0-9]{64}$/);
  assert.match(event.user_data.ph[0], /^[a-f0-9]{64}$/);
  assert.equal(event.custom_data.contents[0].id, "p1");
  assert.match(event.event_source_url, /checkout\/success\?order=ST-1001$/);
});

test("Meta CAPI is inactive without a server access token", async () => {
  const previous = process.env.META_CONVERSIONS_ACCESS_TOKEN;
  delete process.env.META_CONVERSIONS_ACCESS_TOKEN;
  try {
    assert.equal(await sendMetaPurchase({ order, items, siteUrl: "https://streetdotcom.com" }), false);
  } finally {
    if (previous === undefined) delete process.env.META_CONVERSIONS_ACCESS_TOKEN;
    else process.env.META_CONVERSIONS_ACCESS_TOKEN = previous;
  }
});

