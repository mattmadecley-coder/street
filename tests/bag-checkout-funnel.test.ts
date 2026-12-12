import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { bagCheckoutPeople } from "@/lib/analytics-tab-calcs";

test("bag checkout counts per-brand checkout events as well as cart outbound rows, once per person", () => {
  const clicks = [
    { source_component: "cart", anonymous_user_id: "a" },
    { source_component: "product_page", anonymous_user_id: "b" },
    { source_component: "cart", anonymous_user_id: null },
  ];
  const events = [
    { event_type: "cart_checkout_click", anonymous_user_id: "a" },
    { event_type: "cart_checkout_click", anonymous_user_id: "c" },
    { event_type: "cart_checkout_click", anonymous_user_id: "d" },
    { event_type: "add_to_cart", anonymous_user_id: "e" },
  ];
  assert.equal(bagCheckoutPeople(clicks, events), 3);
  assert.equal(bagCheckoutPeople([], []), 0);
});

test("the SQL overview funnel unions cart_checkout_click people into bagCheckout", () => {
  const sql = readFileSync("supabase/migrations/20261225_overview_funnel_bag_checkout.sql", "utf8");
  assert.match(sql, /'product_view', 'add_to_cart', 'cart_checkout_click'/);
  assert.match(sql, /union select uid from ev where event_type = 'cart_checkout_click'/);
  assert.match(sql, /'shoppers', \(select count\(distinct uid\) from oc\)/);
  assert.doesNotMatch(sql, /drop |truncate |delete from/i);
});
