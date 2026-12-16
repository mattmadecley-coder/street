// @ts-nocheck
import test from "node:test";
import assert from "node:assert/strict";
import { countCheckoutProgress, countCheckoutStarts } from "../lib/analytics-store-funnel.ts";

test("checkout starts count visits and people once each", () => {
  const result = countCheckoutStarts([
    { anonymous_user_id: "a", session_id: "s1" },
    { anonymous_user_id: "a", session_id: "s1" },
    { anonymous_user_id: "a", session_id: "s2" },
    { anonymous_user_id: "b", session_id: "s3" },
  ]);
  assert.deepEqual(result, { sessions: 3, people: 2, events: 4 });
});

test("rows with no ids still count as events but not people or visits", () => {
  const result = countCheckoutStarts([{ anonymous_user_id: null, session_id: null }]);
  assert.deepEqual(result, { sessions: 0, people: 0, events: 1 });
});

test("nothing started is all zeros", () => {
  assert.deepEqual(countCheckoutStarts([]), { sessions: 0, people: 0, events: 0 });
});

test("checkout progress counts events, sessions and people per step", () => {
  const result = countCheckoutProgress([
    { event_type: "checkout_submit_clicked", anonymous_user_id: "a", session_id: "s1" },
    { event_type: "checkout_submit_clicked", anonymous_user_id: "a", session_id: "s1" },
    { event_type: "checkout_payment_attempted", anonymous_user_id: "a", session_id: "s1" },
    { event_type: "checkout_payment_failed", anonymous_user_id: "b", session_id: "s2" },
    { event_type: "not_a_checkout_event", anonymous_user_id: "c", session_id: "s3" },
  ]);
  assert.deepEqual(result.steps.checkout_submit_clicked, { sessions: 1, people: 1, events: 2 });
  assert.deepEqual(result.steps.checkout_payment_attempted, { sessions: 1, people: 1, events: 1 });
  assert.deepEqual(result.steps.checkout_payment_failed, { sessions: 1, people: 1, events: 1 });
  assert.deepEqual(result.steps.checkout_address_completed, { sessions: 0, people: 0, events: 0 });
});
