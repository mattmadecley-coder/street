// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { createHmac } from "node:crypto";
import { cleanKey, stripeMode, stripePublishableKey, stripeSecretKey, stripeWebhookSecret, verifyStripeSignature } from "../lib/stripe-api.ts";

const ENV = ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "STRIPE_TEST_SECRET_KEY", "STRIPE_TEST_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_TEST_WEBHOOK_SECRET", "NEXT_PUBLIC_SITE_URL", "STREET_ENV"];
const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const sign = (body: string, secret: string, t: number) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

test("accepts a correct signature and rejects wrong secrets, edited bodies, stale times and junk", () => {
  const body = '{"id":"evt_1"}';
  const now = 1_800_000_000;
  const header = sign(body, "whsec_a", now);
  assert.equal(verifyStripeSignature(body, header, "whsec_a", now), true);
  assert.equal(verifyStripeSignature(body, header, "whsec_b", now), false);
  assert.equal(verifyStripeSignature(body + " ", header, "whsec_a", now), false);
  assert.equal(verifyStripeSignature(body, header, "whsec_a", now + 301), false, "too old");
  assert.equal(verifyStripeSignature(body, header, "whsec_a", now - 301), false, "too far ahead");
  assert.equal(verifyStripeSignature(body, null, "whsec_a", now), false);
  assert.equal(verifyStripeSignature(body, "garbage", "whsec_a", now), false);
  assert.equal(verifyStripeSignature(body, `t=${now},v1=zz`, "whsec_a", now), false);
  assert.equal(verifyStripeSignature(body, header, "", now), false);
});

test("any one of several signatures may match (Stripe sends two while a secret is being rotated)", () => {
  const body = "{}";
  const now = 1_800_000_000;
  const good = sign(body, "whsec_new", now).split(",")[1];
  assert.equal(verifyStripeSignature(body, `t=${now},v1=${"0".repeat(64)},${good}`, "whsec_new", now), true);
});

test("the staging site refuses live keys so it can never take real money", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://staging.streetdotcom.com";
  process.env.STRIPE_SECRET_KEY = "sk_live_abc";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_live_abc";
  assert.equal(stripeSecretKey(), null);
  assert.equal(stripePublishableKey(), null);
  assert.equal(stripeMode(), null);
  process.env.STRIPE_SECRET_KEY = "sk_test_abc";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_abc";
  assert.equal(stripeMode(), "test");
});

test("the real site may use live keys, but a test key paired with a live one is refused", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://streetdotcom.com";
  delete process.env.STREET_ENV;
  process.env.STRIPE_SECRET_KEY = "sk_live_abc";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_live_abc";
  assert.equal(stripeMode(), "live");
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_abc";
  assert.equal(stripeMode(), null);
});

test("staging prefers the separate sandbox keys and webhook secret", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://staging.streetdotcom.com";
  process.env.STRIPE_SECRET_KEY = "sk_test_fallback";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_fallback";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_fallback";
  process.env.STRIPE_TEST_SECRET_KEY = "sk_test_sandbox";
  process.env.STRIPE_TEST_PUBLISHABLE_KEY = "pk_test_sandbox";
  process.env.STRIPE_TEST_WEBHOOK_SECRET = "whsec_sandbox";
  assert.equal(stripeSecretKey(), "sk_test_sandbox");
  assert.equal(stripePublishableKey(), "pk_test_sandbox");
  assert.equal(stripeWebhookSecret(), "whsec_sandbox");
  assert.equal(stripeMode(), "test");
});

test("production ignores sandbox-only keys", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://streetdotcom.com";
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  process.env.STRIPE_TEST_SECRET_KEY = "sk_test_sandbox";
  process.env.STRIPE_TEST_PUBLISHABLE_KEY = "pk_test_sandbox";
  process.env.STRIPE_TEST_WEBHOOK_SECRET = "whsec_sandbox";
  assert.equal(stripeSecretKey(), null);
  assert.equal(stripePublishableKey(), null);
  assert.equal(stripeWebhookSecret(), null);
  assert.equal(stripeMode(), null);
});

test("keys must look like Stripe keys and the webhook secret must start with whsec_", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://streetdotcom.com";
  process.env.STRIPE_SECRET_KEY = "not-a-key";
  assert.equal(stripeSecretKey(), null);
  process.env.STRIPE_WEBHOOK_SECRET = "abc";
  assert.equal(stripeWebhookSecret(), null);
  process.env.STRIPE_WEBHOOK_SECRET = " whsec_123 ";
  assert.equal(stripeWebhookSecret(), "whsec_123");
});

test("stray quotes, commas and spaces around a pasted key are ignored", () => {
  assert.equal(cleanKey("  pk_test_abc123,"), "pk_test_abc123");
  assert.equal(cleanKey("\"sk_test_abc123\";"), "sk_test_abc123");
  assert.equal(cleanKey(undefined), "");
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_abc123,";
  process.env.STRIPE_SECRET_KEY = "sk_test_abc123 ";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_abc123,";
  assert.equal(stripePublishableKey(), "pk_test_abc123");
  assert.equal(stripeSecretKey(), "sk_test_abc123");
  assert.equal(stripeWebhookSecret(), "whsec_abc123");
  assert.equal(stripeMode(), "test");
});
