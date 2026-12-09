// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { __reset, __table, LIVE_MAX_ROWS } from "./fakes/supabase-rest.ts";
import { brandsWithTraffic, computeBrandReportStats } from "../lib/brand-report.ts";

// D1: the brand report read its rows with unpaged requests, which the live API silently
// truncates at 1,000 rows. A busy brand's counts (and the list of brands that get a daily
// report at all) were therefore capped without any error. These tests use the same cap.

const DAY = "2026-12-01";
const inDay = "2026-12-01T15:00:00.000Z";
const pad = (n: number) => String(n).padStart(6, "0");

function clicks(count: number, brand: string, extra: Record<string, unknown> = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: `c-${brand}-${pad(i)}`, brand_slug: brand, excluded: false, created_at: inDay,
    product_id: null, product_slug: null, product_title: null, product_price: null,
    anonymous_user_id: `user-${i}`, ...extra,
  }));
}
function events(count: number, brand: string, type: string) {
  return Array.from({ length: count }, (_, i) => ({
    id: `e-${type}-${brand}-${pad(i)}`, brand_slug: brand, event_type: type, excluded: false, created_at: inDay,
    product_id: null, price: null, anonymous_user_id: `user-${i}`,
  }));
}

describe("D1 brand report paging", () => {
  beforeEach(() => {
    __reset();
    __table("products", []);
    __table("brands", []);
    __table("outbound_clicks", []);
    __table("site_events", []);
  });

  it("the fake caps unpaged reads like the live API (guard for these tests)", async () => {
    __table("outbound_clicks", clicks(1500, "big"));
    const { supabaseRest } = await import("./fakes/supabase-rest.ts");
    const rows = await supabaseRest<unknown[]>("outbound_clicks?select=id");
    assert.equal(rows.length, LIVE_MAX_ROWS);
  });

  it("counts every click for a brand with more than 1,000 rows in the period", async () => {
    __table("outbound_clicks", clicks(1500, "big"));
    const stats = await computeBrandReportStats("big", DAY);
    assert.equal(stats.clicks, 1500);
    assert.equal(stats.allTimeClicks, 1500);
    assert.equal(stats.shoppers, 1500);
    assert.equal(stats.allTimeShoppers, 1500);
  });

  it("counts every checkout click and bag event past 1,000", async () => {
    __table("site_events", [...events(1300, "big", "cart_checkout_click"), ...events(1200, "big", "add_to_cart").map((row, i) => ({ ...row, product_id: `p-${i % 3}` }))]);
    __table("products", [0, 1, 2].map((i) => ({ id: `p-${i}`, title: `P${i}`, handle: `p${i}`, price: 10, primary_image_url: null })));
    const stats = await computeBrandReportStats("big", DAY);
    assert.equal(stats.checkoutShoppers, 1300);
    assert.equal(stats.bagShoppers, 1200);
  });

  it("does not drop or double count rows at page boundaries", async () => {
    for (const total of [499, 500, 501, 999, 1000, 1001, 1999, 2000, 2001]) {
      __table("outbound_clicks", clicks(total, "edge"));
      const stats = await computeBrandReportStats("edge", DAY);
      assert.equal(stats.clicks, total, `period clicks for ${total}`);
      assert.equal(stats.allTimeClicks, total, `all-time clicks for ${total}`);
    }
  });

  it("does not touch rows from other brands, excluded rows, or other days", async () => {
    __table("outbound_clicks", [
      ...clicks(1200, "mine"),
      ...clicks(50, "other"),
      ...clicks(30, "mine", { excluded: true }).map((row, i) => ({ ...row, id: `x-${i}` })),
      ...clicks(20, "mine", { created_at: "2026-11-20T15:00:00.000Z" }).map((row, i) => ({ ...row, id: `old-${i}`, anonymous_user_id: `old-user-${i}` })),
    ]);
    const stats = await computeBrandReportStats("mine", DAY);
    assert.equal(stats.clicks, 1200);
    assert.equal(stats.allTimeClicks, 1220);
  });

  it("lists a brand whose only traffic sits past the first 1,000 rows", async () => {
    // 1,100 clicks for brand "a" sort first by id, brand "b" has 5 clicks after them.
    __table("outbound_clicks", [...clicks(1100, "a"), ...clicks(5, "b").map((row, i) => ({ ...row, id: `c-zzz-${i}` }))]);
    __table("site_events", events(1100, "c", "cart_checkout_click").map((row, i) => ({ ...row, id: `e-z-${pad(i)}` })).concat(events(3, "d", "cart_checkout_click").map((row, i) => ({ ...row, id: `e-zz-${i}` }))));
    __table("brands", ["a", "b", "c", "d", "e"].map((slug, i) => ({ id: `brand-${i}`, slug, name: slug.toUpperCase() })));
    const brands = await brandsWithTraffic("2026-12-01T05:00:00.000Z", "2026-12-02T05:00:00.000Z");
    assert.deepEqual(brands.map((brand) => brand.slug).sort(), ["a", "b", "c", "d"]);
  });

  it("still returns no brands when nothing happened", async () => {
    __table("brands", [{ id: "x", slug: "x", name: "X" }]);
    assert.deepEqual(await brandsWithTraffic("2026-12-01T05:00:00.000Z", "2026-12-02T05:00:00.000Z"), []);
  });

  it("handles a brand slug list longer than one page of brands", async () => {
    const slugs = Array.from({ length: 40 }, (_, i) => `brand-${pad(i)}`);
    __table("outbound_clicks", slugs.flatMap((slug) => clicks(2, slug).map((row, i) => ({ ...row, id: `c-${slug}-${i}` }))));
    __table("brands", slugs.map((slug, i) => ({ id: `id-${i}`, slug, name: slug })));
    const brands = await brandsWithTraffic("2026-12-01T05:00:00.000Z", "2026-12-02T05:00:00.000Z");
    assert.equal(brands.length, 40);
  });
});
