// @ts-nocheck -- run with npm test; this file exercises the runtime env configuration.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROCESSING_FEE, processingFeeConfig, processingFeeFor } from "../lib/processing-fee.ts";

const ENV = ["STRIPE_PROCESSING_FEE_PERCENT", "STRIPE_PROCESSING_FEE_INTERNATIONAL_EXTRA_PERCENT", "STRIPE_PROCESSING_FEE_FIXED_CENTS"];
const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test("grosses up the domestic estimate so the fee itself is covered", () => {
  assert.equal(processingFeeFor(12_800, "US"), 414);
  assert.equal(processingFeeFor(0, "US"), 0);
});

test("adds the configured international uplift", () => {
  assert.equal(processingFeeFor(12_800, "GB"), 621);
  assert.equal(processingFeeFor(12_800, "CA"), 621);
});

test("rates can be configured by environment and invalid values fall back safely", () => {
  process.env.STRIPE_PROCESSING_FEE_PERCENT = "3";
  process.env.STRIPE_PROCESSING_FEE_INTERNATIONAL_EXTRA_PERCENT = "2";
  process.env.STRIPE_PROCESSING_FEE_FIXED_CENTS = "35";
  assert.deepEqual(processingFeeConfig(), { domesticPercent: 3, internationalExtraPercent: 2, fixedCents: 35 });
  assert.equal(processingFeeFor(10_000, "US"), 346);

  process.env.STRIPE_PROCESSING_FEE_PERCENT = "not-a-number";
  process.env.STRIPE_PROCESSING_FEE_FIXED_CENTS = "-1";
  assert.equal(processingFeeConfig().domesticPercent, DEFAULT_PROCESSING_FEE.domesticPercent);
  assert.equal(processingFeeConfig().fixedCents, 0);
});
