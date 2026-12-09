// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as db from "./fakes/supabase-rest.ts";
import { readFileSync } from "node:fs";
import { listCollections, countCollectionProducts } from "../lib/collections-store.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  db.__reset();
  db.__table("collections", [
    { id: A, slug: "a", title: "A", subtitle: null, cover_image_url: null, is_active: true, sort_order: 1, created_at: "2026-01-01" },
    { id: B, slug: "b", title: "B", subtitle: null, cover_image_url: null, is_active: true, sort_order: 2, created_at: "2026-01-02" },
    { id: C, slug: "c", title: "C", subtitle: null, cover_image_url: null, is_active: false, sort_order: 3, created_at: "2026-01-03" },
  ]);
  db.__table("collection_products", [
    ...Array.from({ length: 5 }, (_, i) => ({ collection_id: A, product_id: `p${i}`, sort_order: i })),
    { collection_id: B, product_id: "p0", sort_order: 0 },
  ]);
});

test("D5: product counts per collection match the rows, and an empty collection is 0", async () => {
  const list = await listCollections();
  assert.deepEqual(list.map((row) => [row.slug, row.productCount]), [["a", 5], ["b", 1], ["c", 0]]);
});

test("D5: counting many collections works in batches and unknown collections are 0", async () => {
  const many = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const counts = await countCollectionProducts([A, ...many]);
  assert.equal(counts.get(A), 5);
  assert.equal(counts.size, 21);
  assert.equal(counts.get(many[3]), 0);
});

test("D5: a failed count read returns the existing empty result (unchanged behavior)", async () => {
  db.__drop("collection_products");
  assert.deepEqual(await listCollections(), []);
});
test("D5: source guard: the list no longer downloads every collection_products row", () => {
  const source = readFileSync(new URL("../lib/collections-store.ts", import.meta.url), "utf8");
  const listStart = source.indexOf("export async function listCollections");
  const listEnd = source.indexOf("export type CollectionWithProducts");
  const listBody = source.slice(listStart, listEnd);
  assert.ok(!listBody.includes("supabaseRestAll"), "listCollections must not page through all link rows");
  assert.ok(listBody.includes("countCollectionProducts"));
});