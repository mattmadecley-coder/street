// @ts-nocheck
import test from "node:test";
import assert from "node:assert/strict";
import { countCheckoutStarts } from "../lib/analytics-store-funnel.ts";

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
