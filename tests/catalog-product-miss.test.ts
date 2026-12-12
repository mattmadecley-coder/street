// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("a product slug the database does not have is a miss, not a 2,000-product catalog scan", () => {
  const src = read("lib/catalog.ts");
  const start = src.indexOf("export async function getProduct(");
  assert.ok(start > 0);
  const body = src.slice(start);
  const direct = body.indexOf("getStoredProduct(slug)");
  const guard = body.indexOf("if (hasSupabaseCatalog()) return { products: [] as StreetProduct[]");
  const scan = body.indexOf("await getCatalog()");
  assert.ok(direct > -1 && guard > direct, "the database lookup runs first");
  assert.ok(scan > guard, "the full catalog scan only runs when no database is configured");
  assert.match(src, /import \{ hasSupabaseCatalog \} from "@\/lib\/supabase-rest"/);
});

test("the single-product lookup still returns a found product before the guard", () => {
  const src = read("lib/catalog.ts");
  assert.match(src, /if \(direct\) return \{ product: direct, source: "database" as const \};/);
});
