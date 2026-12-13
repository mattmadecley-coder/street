// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { safeEmailSearch, summarizeCustomers } from "../lib/admin-customers.ts";

const order = (email, total, paid_at, is_test = false) => ({ email, total_cents: total, paid_at, is_test });

test("orders from the same email are one customer, whatever the letter case", () => {
  const result = summarizeCustomers([
    order("Ada@Example.com", 5400, "2026-12-01T10:00:00Z"),
    order("ada@example.com ", 2600, "2026-12-05T10:00:00Z"),
    order("bo@example.com", 9000, "2026-12-03T10:00:00Z"),
  ], new Set(["ada@example.com"]));
  assert.deepEqual(result.map((c) => c.email), ["ada@example.com", "bo@example.com"]);
  assert.equal(result[0].orders, 2);
  assert.equal(result[0].paidCents, 8000);
  assert.equal(result[0].lastOrderAt, "2026-12-05T10:00:00Z");
  assert.equal(result[0].hasAccount, true);
  assert.equal(result[1].hasAccount, false);
});

test("a buyer with only test orders is marked as test, one real order clears it", () => {
  const [test1, mixed] = summarizeCustomers([
    order("t@example.com", 100, "2026-12-02T00:00:00Z", true),
    order("m@example.com", 100, "2026-12-01T00:00:00Z", true),
    order("m@example.com", 100, "2026-12-01T01:00:00Z", false),
  ], new Set());
  assert.equal(test1.testOnly, true);
  assert.equal(mixed.testOnly, false);
});

test("rows without an email are skipped and nothing gives nothing", () => {
  assert.deepEqual(summarizeCustomers([order(null, 100, null), order("  ", 100, null)], new Set()), []);
  assert.deepEqual(summarizeCustomers([], new Set()), []);
});

test("the search keeps only email characters", () => {
  assert.equal(safeEmailSearch("Ada@Example.com"), "ada@example.com");
  assert.equal(safeEmailSearch("a*,or=(1)&x"), "aor1x");
  assert.equal(safeEmailSearch("x".repeat(200)).length, 80);
});
