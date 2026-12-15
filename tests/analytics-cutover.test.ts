import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHECKOUT_ROLLOUT_AT_MS, checkoutPhaseWindows, crossesCheckoutRollout } from "@/lib/analytics-cutover";

describe("checkout rollout analytics boundary", () => {
  it("splits a range at the exact production rollout", () => {
    const windows = checkoutPhaseWindows(CHECKOUT_ROLLOUT_AT_MS - 60_000, CHECKOUT_ROLLOUT_AT_MS + 120_000);
    assert.deepEqual(windows, [
      { key: "before", startMs: CHECKOUT_ROLLOUT_AT_MS - 60_000, endMs: CHECKOUT_ROLLOUT_AT_MS },
      { key: "after", startMs: CHECKOUT_ROLLOUT_AT_MS, endMs: CHECKOUT_ROLLOUT_AT_MS + 120_000 },
    ]);
    assert.equal(crossesCheckoutRollout(CHECKOUT_ROLLOUT_AT_MS - 1, CHECKOUT_ROLLOUT_AT_MS + 1), true);
  });

  it("does not create empty phases for one-sided ranges", () => {
    assert.deepEqual(checkoutPhaseWindows(CHECKOUT_ROLLOUT_AT_MS - 10, CHECKOUT_ROLLOUT_AT_MS), [
      { key: "before", startMs: CHECKOUT_ROLLOUT_AT_MS - 10, endMs: CHECKOUT_ROLLOUT_AT_MS },
    ]);
    assert.deepEqual(checkoutPhaseWindows(CHECKOUT_ROLLOUT_AT_MS, CHECKOUT_ROLLOUT_AT_MS + 10), [
      { key: "after", startMs: CHECKOUT_ROLLOUT_AT_MS, endMs: CHECKOUT_ROLLOUT_AT_MS + 10 },
    ]);
    assert.equal(crossesCheckoutRollout(CHECKOUT_ROLLOUT_AT_MS - 10, CHECKOUT_ROLLOUT_AT_MS), false);
  });
});
