// @ts-nocheck -- run with `npm test` (Node's built-in runner).
// Runs the real syncSingleBrand against the in-memory REST stand-in and a stubbed source feed.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const store = await import("../lib/catalog-store.ts?sync-stubs");
const rest = await import("./fakes/supabase-rest.ts");
const source = await import("./fakes/source-import.ts");

const BRAND = { slug: "fixture", name: "Fixture", storeUrl: "https://fixture.example", logoUrl: undefined, featured: false };

const importedProduct = (i: number, over: Record<string, unknown> = {}) => ({
  externalId: `ext-${i}`, handle: `item-${i}`, title: `Item ${i}`, description: "", sourceUrl: `https://fixture.example/products/item-${i}`,
  price: 10, stockStatus: "in_stock", isPreorder: false, category: "Tops", tags: [], images: [`https://cdn.example/${i}.jpg`], colors: [], sizes: [], variants: [], ...over,
});
const storedProduct = (brandId: string, i: number, active = true) => ({
  id: `id-${i}`, brand_id: brandId, external_id: `ext-${i}`, handle: `item-${i}`, title: `Item ${i}`, price: 10, compare_at_price: null,
  stock_status: "in_stock", is_preorder: false, category: "Tops", tags: [], colors: [], sizes: [], is_active: active, primary_image_url: `https://cdn.example/${i}.jpg`,
});
const activeCount = () => rest.__rows("products").filter((row) => row.is_active).length;
const lastRun = () => rest.__rows("catalog_sync_runs").at(-1);

function seed(count: number) {
  rest.__reset();
  rest.__table("brands", [{ id: "brand-1", slug: "fixture", name: "Fixture", store_url: BRAND.storeUrl, is_active: true, catalog_enabled: true }]);
  rest.__table("products", Array.from({ length: count }, (_, i) => storedProduct("brand-1", i)));
  rest.__table("product_images", []);
  rest.__table("product_variants", []);
  rest.__table("catalog_sync_runs", []);
  rest.__rpc("products_with_images", () => []);
}

beforeEach(() => source.__setFeed(null));

test("a size-only cost change updates variants even when the first size stays the same", async () => {
  seed(1);
  rest.__update("products", () => true, { product_variants: ["S", "M"].map(external_id => ({ external_id, price: 10, available: true })) });
  source.__setFeed(() => [importedProduct(0, { variants: ["S", "M"].map(externalId => ({
    externalId, title: externalId, price: externalId === "S" ? 10 : 15, available: true,
  })) })]);
  assert.equal((await store.syncSingleBrand(BRAND)).ok, true);
  assert.equal(rest.__rows("product_variants").find(row => row.external_id === "M")?.price, 15);
});

test("an unchanged feed leaves every product live", async () => {
  seed(100);
  source.__setFeed(() => Array.from({ length: 100 }, (_, i) => importedProduct(i)));
  const result = await store.syncSingleBrand(BRAND);
  assert.equal(result.ok, true);
  assert.equal(activeCount(), 100);
  assert.equal(lastRun().status, "success");
});

test("products the feed dropped go inactive, everything else stays live, new products arrive", async () => {
  seed(100);
  source.__setFeed(() => [...Array.from({ length: 96 }, (_, i) => importedProduct(i)), importedProduct(500)]); // drops 96..99, adds 500
  const result = await store.syncSingleBrand(BRAND);
  assert.equal(result.ok, true);
  const rows = rest.__rows("products");
  assert.equal(rows.filter((row) => row.is_active).length, 97);
  assert.deepEqual(rows.filter((row) => !row.is_active).map((row) => row.external_id).sort(), ["ext-96", "ext-97", "ext-98", "ext-99"]);
  assert.ok(rows.some((row) => row.external_id === "ext-500" && row.is_active));
});

test("a changed product is updated and stays live", async () => {
  seed(20);
  source.__setFeed(() => Array.from({ length: 20 }, (_, i) => importedProduct(i, i === 3 ? { price: 25 } : {})));
  assert.equal((await store.syncSingleBrand(BRAND)).ok, true);
  const row = rest.__rows("products").find((r) => r.external_id === "ext-3");
  assert.equal(Number(row.price), 25);
  assert.equal(row.is_active, true);
  assert.equal(activeCount(), 20);
});

test("a partial feed (20 of 500) is refused with nothing changed, and approving it applies it", async () => {
  seed(500);
  source.__setFeed(() => Array.from({ length: 20 }, (_, i) => importedProduct(i)));
  const refused = await store.syncSingleBrand(BRAND);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /^Large removal stopped: this sync would remove 480 of 500 live products \(96%\)/);
  assert.equal(activeCount(), 500, "no product was touched");
  assert.equal(lastRun().status, "failed");
  assert.match(lastRun().error_message, /Large removal stopped/);

  const approved = await store.syncSingleBrand(BRAND, { approveLargeRemoval: true });
  assert.equal(approved.ok, true);
  assert.equal(activeCount(), 20);
});

test("a failure part-way through the writes leaves the brand fully live", async () => {
  seed(50);
  rest.__drop("product_variants"); // the variants write will throw after the product upserts
  source.__setFeed(() => [...Array.from({ length: 47 }, (_, i) => importedProduct(i, i === 0 ? { price: 99, variants: [{ externalId: "v1", title: "S", price: 99, available: true }] } : {}))]); // one change, three dropped
  const result = await store.syncSingleBrand(BRAND);
  assert.equal(result.ok, false);
  assert.equal(activeCount(), 50, "the old sync left every product inactive here; now nothing is hidden");
  assert.equal(lastRun().status, "failed");
});

test("a source that returns nothing still changes nothing", async () => {
  seed(30);
  source.__setFeed(() => []);
  const result = await store.syncSingleBrand(BRAND);
  assert.equal(result.ok, false);
  assert.match(result.error, /did not return any products/);
  assert.equal(activeCount(), 30);
});

test("a renamed product (same handle, new external id) is relinked, not removed", async () => {
  seed(30);
  source.__setFeed(() => Array.from({ length: 30 }, (_, i) => importedProduct(i, i === 5 ? { externalId: "ext-new-5" } : {})));
  const result = await store.syncSingleBrand(BRAND);
  assert.equal(result.ok, true);
  assert.equal(activeCount(), 30);
  assert.equal(rest.__rows("products").filter((row) => row.handle === "item-5").length, 1);
});
