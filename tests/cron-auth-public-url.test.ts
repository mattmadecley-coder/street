// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { isAuthorizedCronRequest, qstashCandidateUrls } from "../lib/cron-auth.ts";

const KEY = "test-signing-key";
const OTHER = "a-different-signing-key";
const PUBLIC = "https://streetdotcom.com";

async function sign(url: string, body = "", key = KEY) {
  return new SignJWT({ body: createHash("sha256").update(body).digest("base64url") })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("Upstash")
    .setSubject(url)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(key));
}

async function withEnv(values: Record<string, string>, run: () => Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(values)) { saved[k] = process.env[k]; process.env[k] = values[k]; }
  try { await run(); } finally {
    for (const k of Object.keys(values)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

const ENV = { CRON_SECRET: "s3cret", QSTASH_CURRENT_SIGNING_KEY: KEY, QSTASH_NEXT_SIGNING_KEY: OTHER, NEXT_PUBLIC_SITE_URL: PUBLIC };

test("candidate urls: request url first, then the public site url with the same path and query", () => {
  assert.deepEqual(qstashCandidateUrls("http://0.0.0.0:3000/api/cron/catalog?x=1", { NEXT_PUBLIC_SITE_URL: PUBLIC + "/" }), [
    "http://0.0.0.0:3000/api/cron/catalog?x=1",
    "https://streetdotcom.com/api/cron/catalog?x=1",
  ]);
  // No public url configured, or already identical: just the request url.
  assert.deepEqual(qstashCandidateUrls("https://streetdotcom.com/api/cron/daily", { NEXT_PUBLIC_SITE_URL: PUBLIC }), ["https://streetdotcom.com/api/cron/daily"]);
  assert.deepEqual(qstashCandidateUrls("http://0.0.0.0:3000/api/cron/daily", {}), ["http://0.0.0.0:3000/api/cron/daily"]);
  // Garbage never throws.
  assert.deepEqual(qstashCandidateUrls("not a url", { NEXT_PUBLIC_SITE_URL: PUBLIC }), ["not a url"]);
});

test("a genuine QStash signature is accepted when the request carries the container's internal host", async () => {
  await withEnv(ENV, async () => {
    const signature = await sign(`${PUBLIC}/api/cron/catalog`);
    const internal = new Request("http://0.0.0.0:3000/api/cron/catalog", { headers: { "upstash-signature": signature } });
    assert.equal(await isAuthorizedCronRequest(internal), true);
  });
});

test("the public-url fallback does not widen access: wrong path, wrong key, wrong body and no signature are still refused", async () => {
  await withEnv(ENV, async () => {
    const good = await sign(`${PUBLIC}/api/cron/catalog`);
    // Signed for catalog, replayed against another route.
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/alerts", { headers: { "upstash-signature": good } })), false);
    // Signed for a different host.
    const otherHost = await sign("https://evil.example/api/cron/catalog");
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog", { headers: { "upstash-signature": otherHost } })), false);
    // Signed with an unknown key.
    const wrongKey = await sign(`${PUBLIC}/api/cron/catalog`, "", "attacker-key");
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog", { headers: { "upstash-signature": wrongKey } })), false);
    // Body tampered.
    const tampered = await sign(`${PUBLIC}/api/cron/catalog`, "{\"x\":1}");
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog", { headers: { "upstash-signature": tampered } })), false);
    // No signature, no bearer.
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog")), false);
  });
});

test("the query string is part of what is signed", async () => {
  await withEnv(ENV, async () => {
    const signature = await sign(`${PUBLIC}/api/cron/catalog?brand=a`);
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog?brand=a", { headers: { "upstash-signature": signature } })), true);
    assert.equal(await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog?brand=b", { headers: { "upstash-signature": signature } })), false);
  });
});

test("a rejected signature leaves one log line with only origins and paths, never the signature or keys", async () => {
  await withEnv(ENV, async () => {
    const lines: unknown[][] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => { lines.push(args); };
    try {
      const wrongKey = await sign(`${PUBLIC}/api/cron/catalog`, "", "attacker-key");
      await isAuthorizedCronRequest(new Request("http://0.0.0.0:3000/api/cron/catalog", { headers: { "upstash-signature": wrongKey } }));
    } finally { console.warn = original; }
    assert.equal(lines.length, 1);
    const printed = JSON.stringify(lines[0]);
    assert.match(printed, /Street cron QStash signature rejected/);
    assert.match(printed, /0\.0\.0\.0:3000\/api\/cron\/catalog/);
    assert.doesNotMatch(printed, /attacker-key|test-signing-key|eyJ/);
  });
});
