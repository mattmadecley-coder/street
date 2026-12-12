// @ts-nocheck -- run with `npm test`. Talks to the in-memory stand-in for the database (tests/fakes/supabase-rest.ts).
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { clearCommerceSettingsCache } from "../lib/commerce-settings.ts";
import { hashCode, hashToken, requestLoginCode, verifyLoginCode } from "../lib/customer-auth.ts";

const ENV = ["NEXT_PUBLIC_SITE_URL", "RESEND_API_KEY", "STREET_ENV"];
const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));

beforeEach(() => {
  db.__reset();
  for (const name of ["customers", "customer_login_codes", "customer_sessions", "orders", "commerce_settings"]) db.__table(name);
  clearCommerceSettingsCache();
  process.env.NEXT_PUBLIC_SITE_URL = "https://staging.streetdotcom.com";
  delete process.env.RESEND_API_KEY;
  delete process.env.STREET_ENV;
});
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test("a code is stored only as a hash, and is handed back only on staging with no email service", async () => {
  const result = await requestLoginCode("Ada@Example.com");
  assert.equal(result.ok, true);
  assert.match(result.devCode, /^\d{6}$/);
  const [row] = db.__rows("customer_login_codes");
  assert.equal(row.email, "ada@example.com");
  assert.equal(row.code_hash, hashCode("ada@example.com", result.devCode));
  assert.ok(!JSON.stringify(row).includes(result.devCode));

  process.env.NEXT_PUBLIC_SITE_URL = "https://streetdotcom.com";
  const live = await requestLoginCode("bob@example.com");
  assert.equal(live.ok, true);
  assert.equal(live.devCode, undefined, "the real site never shows the code on screen");
});

test("junk emails are refused and at most five codes go out per hour per email", async () => {
  assert.deepEqual(await requestLoginCode("nope"), { ok: false, reason: "bad_email" });
  for (let i = 0; i < 5; i++) assert.equal((await requestLoginCode("ada@example.com")).ok, true);
  assert.deepEqual(await requestLoginCode("ada@example.com"), { ok: false, reason: "rate_limited" });
  assert.equal((await requestLoginCode("someone@example.com")).ok, true);
});

test("the right code signs in, makes the account, links guest orders and makes a hashed session", async () => {
  db.__push("orders", { id: "o1", email: "ada@example.com", customer_id: null });
  const { devCode } = await requestLoginCode("ada@example.com");
  const result = await verifyLoginCode("ada@example.com", devCode);
  assert.equal(result.ok, true);
  assert.equal(result.customer.email, "ada@example.com");
  assert.equal(db.__rows("orders")[0].customer_id, result.customer.id);
  const [session] = db.__rows("customer_sessions");
  assert.equal(session.token_hash, hashToken(result.token));
  assert.notEqual(session.token_hash, result.token);
  assert.ok(result.expiresAt.getTime() > Date.now() + 29 * 24 * 3600_000);
});

test("a code works once", async () => {
  const { devCode } = await requestLoginCode("ada@example.com");
  assert.equal((await verifyLoginCode("ada@example.com", devCode)).ok, true);
  assert.deepEqual(await verifyLoginCode("ada@example.com", devCode), { ok: false, reason: "expired" });
});

test("wrong guesses are counted and the code locks after five", async () => {
  const { devCode } = await requestLoginCode("ada@example.com");
  const wrong = devCode === "000000" ? "111111" : "000000";
  for (let i = 0; i < 4; i++) assert.deepEqual(await verifyLoginCode("ada@example.com", wrong), { ok: false, reason: "wrong" });
  assert.deepEqual(await verifyLoginCode("ada@example.com", wrong), { ok: false, reason: "locked" });
  assert.deepEqual(await verifyLoginCode("ada@example.com", devCode), { ok: false, reason: "locked" }, "even the right code is refused once locked");
  assert.equal(db.__rows("customer_sessions").length, 0);
});

test("an old code and a code for someone else do not work", async () => {
  const { devCode } = await requestLoginCode("ada@example.com", Date.now() - 11 * 60_000);
  assert.deepEqual(await verifyLoginCode("ada@example.com", devCode), { ok: false, reason: "expired" });
  const fresh = await requestLoginCode("bob@example.com");
  assert.equal((await verifyLoginCode("ada@example.com", fresh.devCode)).ok, false);
  assert.equal((await verifyLoginCode("bob@example.com", `${fresh.devCode.slice(0, 3)} ${fresh.devCode.slice(3)}`)).ok, true, "spaces in a pasted code are fine");
});
