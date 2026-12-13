// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { ABANDONED_AFTER_HOURS, isAbandoned } from "../lib/order-cleanup.ts";

const now = Date.parse("2026-12-12T12:00:00Z");

test("an unpaid order is abandoned after a day, not before", () => {
  assert.equal(ABANDONED_AFTER_HOURS, 24);
  assert.equal(isAbandoned("2026-12-11T12:00:01Z", now), false);
  assert.equal(isAbandoned("2026-12-11T12:00:00Z", now), true);
  assert.equal(isAbandoned("2026-12-01T00:00:00Z", now), true);
});

test("a missing or broken date is never treated as abandoned", () => {
  assert.equal(isAbandoned(null, now), false);
  assert.equal(isAbandoned(undefined, now), false);
  assert.equal(isAbandoned("not a date", now), false);
});

test("the window can be changed", () => {
  assert.equal(isAbandoned("2026-12-12T10:00:00Z", now, 1), true);
  assert.equal(isAbandoned("2026-12-12T10:00:00Z", now, 3), false);
});
