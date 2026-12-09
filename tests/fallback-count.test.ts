// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as db from "./fakes/supabase-rest.ts";
import { countFallbackProducts, FALLBACK_MODEL } from "../lib/classification-requeue.ts";

test("countFallbackProducts counts placeholder products, and reports null (not 0) when the read fails", async () => {
  db.__reset();
  db.__table("products", [
    { id: "a", classification_status: "needs_review", classification_model: FALLBACK_MODEL, is_active: true },
    { id: "b", classification_status: "classified", classification_model: "deepseek/deepseek-chat", is_active: true },
  ]);
  assert.equal(await countFallbackProducts(), 1);

  db.__reset(); // no products table at all: the read fails
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await countFallbackProducts(), null);
  } finally {
    console.error = original;
  }
});

test("both admin pages say so when the count is unavailable instead of silently showing none", () => {
  const home = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const products = readFileSync(new URL("../app/admin/products/page.tsx", import.meta.url), "utf8");
  assert.match(home, /aiFallbackRaw === null \? "the placeholder-category count"/);
  assert.match(products, /fallbackRaw === null && status !== "trash"/);
});
