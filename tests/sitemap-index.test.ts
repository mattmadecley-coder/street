// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { PRODUCTS_PER_SITEMAP, sitemapIndexXml, sitemapPageCount } from "../lib/sitemap-index.ts";

test("page count: always at least one file, then one per 10,000 products", () => {
  assert.equal(sitemapPageCount(0), 1);
  assert.equal(sitemapPageCount(1), 1);
  assert.equal(sitemapPageCount(PRODUCTS_PER_SITEMAP), 1);
  assert.equal(sitemapPageCount(PRODUCTS_PER_SITEMAP + 1), 2);
  assert.equal(sitemapPageCount(25_000), 3);
});

test("index lists every numbered sitemap file the app serves, as absolute URLs", () => {
  const xml = sitemapIndexXml("https://streetdotcom.com", 3);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locs, [
    "https://streetdotcom.com/sitemap/0.xml",
    "https://streetdotcom.com/sitemap/1.xml",
    "https://streetdotcom.com/sitemap/2.xml",
  ]);
});

test("index is a valid sitemapindex document with the standard namespace", () => {
  const xml = sitemapIndexXml("https://streetdotcom.com", 1, "2026-12-09T10:00:00.000Z");
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(xml.includes("<lastmod>2026-12-09T10:00:00.000Z</lastmod>"));
  assert.ok(xml.trimEnd().endsWith("</sitemapindex>"));
});

test("index never lists zero files, strips a trailing slash and escapes XML characters", () => {
  const empty = sitemapIndexXml("https://streetdotcom.com/", 0);
  assert.equal([...empty.matchAll(/<loc>/g)].length, 1);
  assert.ok(empty.includes("<loc>https://streetdotcom.com/sitemap/0.xml</loc>"));
  const odd = sitemapIndexXml("https://example.com/a&b", 1);
  assert.ok(odd.includes("https://example.com/a&amp;b/sitemap/0.xml"));
});
