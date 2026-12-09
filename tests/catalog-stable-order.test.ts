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

// Every other supabaseRestAll read that sorts on a timestamp (or on nothing) gets a unique tiebreaker as well.
const expectations = [
  ["lib/catalog-store.ts", "street_category=neq.&order=last_synced_at.desc,id.desc"],
  ["lib/catalog-page.ts", "catalog_product_popularity?select=product_id,popularity_score&order=product_id.asc"],
  ["lib/collections-store.ts", "select=collection_id,product_id,sort_order&order=sort_order.asc,collection_id.asc,product_id.asc"],
  ["lib/recent-catalog-diagnostics.ts", "&order=created_at.desc,id.desc"],
  ["lib/recent-products.ts", "&order=created_at.desc,id.desc"],
  ["lib/email-campaigns.ts", "complained_at&order=created_at.asc,id.asc"],
  ["lib/email-segments.ts", "&order=created_at.desc,id.desc"],
  ["lib/email-send.ts", "status=eq.subscribed&order=created_at.asc,id.asc"],
  ["lib/fit-wars.ts", "select=choice_outfit_id&order=created_at.asc,id.asc"],
  ["lib/email-overview.ts", "click_count,created_at&order=created_at.desc,id.desc"],
  ["lib/email-overview.ts", "order=created_at.desc,id.desc`"],
  ["lib/email-overview.ts", "status=eq.sent&order=created_at.desc,id.desc"],
  ["lib/analytics-growth.ts", "order=day.desc,source_component.asc,position.asc"],
];

for (const [file, fragment] of expectations) {
  test(`${file} pages in a total order (${fragment.slice(-48)})`, () => {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok(text.includes(fragment), `${file} should contain ${fragment}`);
  });
}
