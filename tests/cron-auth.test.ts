// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { hasCronSecretAccess, hasQStashSignature, isAuthorizedCronRequest } from "../lib/cron-auth.ts";

const SIGNING_KEY = "test-signing-key";
const OTHER_SIGNING_KEY = "a-different-signing-key";

function bodyHash(body: string) {
  return createHash("sha256").update(body).digest("base64url");
}

// Mirrors exactly what @upstash/qstash's Receiver.verify checks: an HS256 JWT
// issued by "Upstash", `sub` equal to the target URL, and `body` equal to the
// base64url SHA-256 hash of the request body.
async function signLikeQStash(url: string, body: string, key = SIGNING_KEY) {
  return new SignJWT({ body: bodyHash(body) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("Upstash")
    .setSubject(url)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(key));
}

test("with a secret set, only the exact bearer token is accepted", () => {
  const env = { CRON_SECRET: "s3cret", NODE_ENV: "production" };
  assert.equal(hasCronSecretAccess("Bearer s3cret", env), true);
  assert.equal(hasCronSecretAccess("Bearer s3cre", env), false);
  assert.equal(hasCronSecretAccess("Bearer s3cret ", env), false);
  assert.equal(hasCronSecretAccess("bearer s3cret", env), false);
  assert.equal(hasCronSecretAccess("s3cret", env), false);
  assert.equal(hasCronSecretAccess("", env), false);
  assert.equal(hasCronSecretAccess(null, env), false);
});

test("production without a secret rejects everyone instead of opening the endpoint", () => {
  assert.equal(hasCronSecretAccess(null, { NODE_ENV: "production" }), false);
  assert.equal(hasCronSecretAccess("Bearer anything", { NODE_ENV: "production" }), false);
  assert.equal(hasCronSecretAccess(null, { CRON_SECRET: "", NODE_ENV: "production" }), false);
});

test("local development without a secret stays open so cron routes can be tried by hand", () => {
  assert.equal(hasCronSecretAccess(null, { NODE_ENV: "development" }), true);
  assert.equal(hasCronSecretAccess(null, {}), true);
});

test("hasQStashSignature accepts a genuinely-signed request and rejects everything else", async () => {
  const env = { QSTASH_CURRENT_SIGNING_KEY: SIGNING_KEY, QSTASH_NEXT_SIGNING_KEY: OTHER_SIGNING_KEY };
  const url = "https://streetdotcom.com/api/cron/daily";
  const body = "";
  const validSignature = await signLikeQStash(url, body);

  assert.equal(await hasQStashSignature(validSignature, url, body, env), true);

  // Signed for a different route -- must not authorize this one.
  const wrongUrlSignature = await signLikeQStash("https://streetdotcom.com/api/cron/alerts", body);
  assert.equal(await hasQStashSignature(wrongUrlSignature, url, body, env), false);

  // Signed over different body content than what's actually being verified.
  const wrongBodySignature = await signLikeQStash(url, JSON.stringify({ slug: "tampered" }));
  assert.equal(await hasQStashSignature(wrongBodySignature, url, body, env), false);

  // Valid shape, but signed with a key that isn't either of our configured signing keys.
  const unknownKeySignature = await signLikeQStash(url, body, "some-attackers-key");
  assert.equal(await hasQStashSignature(unknownKeySignature, url, body, env), false);

  // No signature at all, or signing keys not configured -- never silently passes.
  assert.equal(await hasQStashSignature(null, url, body, env), false);
  assert.equal(await hasQStashSignature(validSignature, url, body, {}), false);
});

test("hasQStashSignature accepts the NEXT signing key too (covers key rotation)", async () => {
  const env = { QSTASH_CURRENT_SIGNING_KEY: SIGNING_KEY, QSTASH_NEXT_SIGNING_KEY: OTHER_SIGNING_KEY };
  const url = "https://streetdotcom.com/api/cron/daily";
  const signedWithNextKey = await signLikeQStash(url, "", OTHER_SIGNING_KEY);
  assert.equal(await hasQStashSignature(signedWithNextKey, url, "", env), true);
});

test("isAuthorizedCronRequest accepts either a bearer secret or a valid QStash signature", async () => {
  const originalCronSecret = process.env.CRON_SECRET;
  const originalCurrentKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
  const originalNextKey = process.env.QSTASH_NEXT_SIGNING_KEY;
  process.env.CRON_SECRET = "s3cret";
  process.env.QSTASH_CURRENT_SIGNING_KEY = SIGNING_KEY;
  process.env.QSTASH_NEXT_SIGNING_KEY = OTHER_SIGNING_KEY;
  try {
    const url = "https://streetdotcom.com/api/cron/daily";

    const bearerRequest = new Request(url, { headers: { authorization: "Bearer s3cret" } });
    assert.equal(await isAuthorizedCronRequest(bearerRequest), true);

    const signature = await signLikeQStash(url, "");
    const qstashRequest = new Request(url, { headers: { "upstash-signature": signature } });
    assert.equal(await isAuthorizedCronRequest(qstashRequest), true);

    const bareRequest = new Request(url);
    assert.equal(await isAuthorizedCronRequest(bareRequest), false);

    const forgedRequest = new Request(url, { headers: { "upstash-signature": "not-a-real-jwt" } });
    assert.equal(await isAuthorizedCronRequest(forgedRequest), false);
  } finally {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = originalCronSecret;
    if (originalCurrentKey === undefined) delete process.env.QSTASH_CURRENT_SIGNING_KEY; else process.env.QSTASH_CURRENT_SIGNING_KEY = originalCurrentKey;
    if (originalNextKey === undefined) delete process.env.QSTASH_NEXT_SIGNING_KEY; else process.env.QSTASH_NEXT_SIGNING_KEY = originalNextKey;
  }
});
