// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectFeedProducts } from "../lib/source-import.ts";

type Page = { ok: true; data: { products?: Array<{ id: number }> } } | { ok: false; retryable: boolean };

const full = (start: number, n = 250): Page => ({ ok: true, data: { products: Array.from({ length: n }, (_, i) => ({ id: start + i })) } });
const noWait = async () => {};
const opts = { sleep: noWait, retryDelaysMs: [1, 1] };

test("reads every page until a short page", async () => {
  const pages: Page[] = [full(0), full(250), full(500, 40)];
  const products = await collectFeedProducts(async (page) => pages[page - 1], opts);
  assert.equal(products.length, 540);
});

test("a later page that fails every retry stops the sync instead of ending the feed", async () => {
  let calls = 0;
  await assert.rejects(
    collectFeedProducts(async (page) => { calls++; return page === 1 ? full(0) : { ok: false, retryable: true }; }, opts),
    /stopped responding on page 2 after 250 products/,
  );
  assert.equal(calls, 1 + 3, "page 1 once, page 2 tried three times");
});

test("a later page that fails once and then works is retried", async () => {
  let page2 = 0;
  const products = await collectFeedProducts(async (page) => {
    if (page === 1) return full(0);
    if (page === 2) { page2++; return page2 === 1 ? { ok: false, retryable: true } : full(250, 10); }
    throw new Error("unexpected page");
  }, opts);
  assert.equal(products.length, 260);
  assert.equal(page2, 2);
});

test("a failed first page returns nothing so the other import tiers can run", async () => {
  assert.deepEqual(await collectFeedProducts(async () => ({ ok: false, retryable: false }), opts), []);
});

test("a non-retryable later failure (not found) stops at once without retrying", async () => {
  let calls = 0;
  await assert.rejects(collectFeedProducts(async (page) => { calls++; return page === 1 ? full(0) : { ok: false, retryable: false }; }, opts), /page 2/);
  assert.equal(calls, 2);
});

test("a repeated page ends the feed; an empty page ends the feed", async () => {
  const repeated = await collectFeedProducts(async () => full(0), opts);
  assert.equal(repeated.length, 250);
  const empty = await collectFeedProducts(async (page) => (page === 1 ? full(0) : { ok: true, data: { products: [] } }), opts);
  assert.equal(empty.length, 250);
});

test("stops at the page cap", async () => {
  const products = await collectFeedProducts(async (page) => full((page - 1) * 250), { ...opts, maxPages: 3 });
  assert.equal(products.length, 750);
});
