// @ts-nocheck -- run with `npm test` (Node's built-in runner).
// Production incident found 2026-12-09: /sitemap/0.xml and /sitemap/1.xml were served with zero URLs because
// Next.js 16 passes the file number as a Promise<string>, which app/sitemap.ts read as a plain number.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { resolveSitemapId, PRODUCTS_PER_SITEMAP } from "../lib/sitemap-index.ts";

process.env.NEXT_PUBLIC_SITE_URL = "https://streetdotcom.test";
const { default: sitemap, generateSitemaps } = await import("../app/sitemap.ts");

const productRows = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `p-${i}`, handle: `item-${String(i).padStart(6, "0")}`, last_synced_at: new Date(Date.UTC(2026, 0, 1) + (count - i) * 1000).toISOString(),
  is_active: true, is_hidden: false, brands: { slug: "acme" },
}));

beforeEach(() => {
  db.__reset();
  db.__table("brands", [{ id: "b1", slug: "acme", name: "Acme", store_url: "https://acme.example.com", is_active: true, product_count: 3, is_featured: false }]);
});

test("resolveSitemapId reads the Promise<string> Next.js passes, plain numbers and strings, and ignores junk", async () => {
  assert.equal(await resolveSitemapId(Promise.resolve("0")), 0);
  assert.equal(await resolveSitemapId(Promise.resolve("3")), 3);
  assert.equal(await resolveSitemapId("2"), 2);
  assert.equal(await resolveSitemapId(1), 1);
  for (const junk of [undefined, null, "abc", "-1", "1.5", Promise.resolve("x")]) assert.equal(await resolveSitemapId(junk), 0, String(junk));
});

test("sitemap 0 (as Next.js 16 calls it) lists the static pages, brands and the first products", async () => {
  db.__table("products", productRows(5));
  const entries = await sitemap({ id: Promise.resolve("0") });
  const urls = entries.map((entry) => entry.url);
  assert.ok(urls.includes("https://streetdotcom.test/"));
  assert.ok(urls.includes("https://streetdotcom.test/catalog"));
  assert.ok(urls.includes("https://streetdotcom.test/brands/acme"));
  assert.equal(urls.filter((url) => url.includes("/products/")).length, 5);
  assert.ok(urls.includes("https://streetdotcom.test/products/acme--item-000000"));
});

test("sitemap 1 holds exactly the products after the first file, and nothing else", async () => {
  db.__table("products", productRows(PRODUCTS_PER_SITEMAP + 7));
  assert.deepEqual(await generateSitemaps(), [{ id: 0 }, { id: 1 }]);
  const first = await sitemap({ id: Promise.resolve("0") });
  const second = await sitemap({ id: Promise.resolve("1") });
  const productUrls = (entries) => entries.map((entry) => entry.url).filter((url) => url.includes("/products/"));
  assert.equal(productUrls(first).length, PRODUCTS_PER_SITEMAP);
  assert.equal(second.length, 7);
  assert.equal(productUrls(second).length, 7);
  assert.equal(new Set([...productUrls(first), ...productUrls(second)]).size, PRODUCTS_PER_SITEMAP + 7, "no product in two files, none missing");
});

test("calling it without an id still returns the first file (older callers)", async () => {
  db.__table("products", productRows(2));
  const entries = await sitemap();
  assert.ok(entries.some((entry) => entry.url === "https://streetdotcom.test/catalog"));
});
