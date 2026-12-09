// @ts-nocheck -- run with `npm test` (Node's built-in runner).
// The admin-typed URL entry points must refuse internal addresses before any network call is made.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fetchBrandMetadata } from "../lib/brand-metadata.ts";
import { findBrandLogo } from "../lib/brand-logo-finder.ts";
import { findBrandContactEmail } from "../lib/brand-contact-finder.ts";
import { fetchPublicProductPages } from "../lib/public-store.ts";
import { inspectStorefront } from "../lib/storefront-health.ts";

const realFetch = globalThis.fetch;
let calls: string[] = [];
beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (url: string) => { calls.push(String(url)); return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }); }) as any;
});
afterEach(() => { globalThis.fetch = realFetch; });

const INTERNAL = ["http://169.254.169.254/latest/meta-data/", "https://169.254.169.254/", "https://127.0.0.1:3000", "https://10.0.0.1", "https://localhost", "https://coolify.internal", "http://example.com"];

test("brand metadata, logo finder, contact finder, public store and storefront health refuse internal store addresses", async () => {
  for (const url of INTERNAL) {
    assert.deepEqual(await fetchBrandMetadata({ slug: "x", name: "X", storeUrl: url }), { logoUrl: null, instagramUrl: null }, url);
    assert.equal(await findBrandLogo(url), null, url);
    assert.equal(await findBrandContactEmail(url), null, url);
    assert.deepEqual(await fetchPublicProductPages(url), [], url);
    await inspectStorefront(url);
  }
  assert.deepEqual(calls, [], `no request may leave the server, saw: ${calls.join(", ")}`);
});
