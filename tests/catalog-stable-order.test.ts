// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Offset paging (supabaseRestAll) over a sort key with ties can repeat some rows and skip others between
// pages. Production had 11,102 of 11,115 sitemap products sharing 173 last_synced_at values, so the live
// sitemap listed 11,115 product URLs but only 10,507 distinct ones (608 products missing, 608 repeated).
const source = readFileSync(new URL("../lib/catalog-store.ts", import.meta.url), "utf8");

function queryFor(fn) {
  const body = source.slice(source.indexOf(`export async function ${fn}`));
  const match = body.match(/supabaseRestAll<[^>]*>\(\s*"([^"]+)"/);
  assert.ok(match, `${fn} calls supabaseRestAll with a literal path`);
  return match[1];
}

test("the sitemap product list is paged in a total order (unique id as the final tiebreaker)", () => {
  const order = queryFor("getAllProductSitemapEntries").match(/order=([^&]+)/)?.[1] ?? "";
  assert.equal(order, "last_synced_at.desc,id.desc");
});

test("the static-params slug list is paged in a total order too", () => {
  const order = queryFor("getAllProductSlugs").match(/order=([^&]+)/)?.[1] ?? "";
  assert.equal(order, "id.asc");
});
