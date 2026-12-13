// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { activeFilterChips, catalogHref, hasActiveFilters, sanitizeCatalogParams } from "../lib/catalog-params.ts";

test("sanitizeCatalogParams keeps known keys as short strings and drops the rest", () => {
  const result = sanitizeCatalogParams({ q: "  hoodie ", brand: "cold-culture", evil: "x", min: 5, sort: "x".repeat(500) });
  assert.equal(result.q, "hoodie");
  assert.equal(result.brand, "cold-culture");
  assert.equal(result.evil, undefined);
  assert.equal(result.min, undefined);
  assert.equal(result.sort.length, 120);
  assert.deepEqual(sanitizeCatalogParams(null), {});
});

test("catalogHref leaves out empty values and page 1", () => {
  assert.equal(catalogHref({}), "/catalog");
  assert.equal(catalogHref({ brand: "a", color: "black" }), "/catalog?brand=a&color=black");
  assert.equal(catalogHref({ brand: "a", page: "4" }), "/catalog?brand=a");
  assert.equal(catalogHref({ brand: "a" }, 3), "/catalog?brand=a&page=3");
});

test("each active filter gets a chip that removes only that filter", () => {
  const params = { brand: "cold-culture", group: "Apparel", category: "Tops", size: "M", color: "black", min: "20", max: "80", availability: "all", q: "hoodie" };
  const chips = activeFilterChips(params, (slug) => (slug === "cold-culture" ? "Cold Culture" : undefined));
  const byKey = Object.fromEntries(chips.map((chip) => [chip.key, chip]));
  assert.equal(byKey.brand.label, "Cold Culture");
  assert.ok(!byKey.brand.href.includes("brand="));
  assert.ok(byKey.brand.href.includes("category=Tops"));
  // Only the deepest category level shows; removing it steps back one level.
  assert.equal(byKey.category.label, "Tops");
  assert.ok(byKey.category.href.includes("group=Apparel"));
  assert.ok(!byKey.category.href.includes("category="));
  assert.equal(byKey.price.label, "$20 to $80");
  assert.ok(!byKey.price.href.includes("min=") && !byKey.price.href.includes("max="));
  assert.equal(byKey.availability.label, "Sold out included");
  assert.equal(byKey.size.label, "Size M");
  assert.equal(byKey.color.label, "Black");
  assert.equal(chips.some((chip) => chip.key === "group"), false);
});

test("removing the top category level also drops the size that belonged to it", () => {
  const chips = activeFilterChips({ group: "Footwear", size: "10" });
  const group = chips.find((chip) => chip.key === "group");
  assert.equal(group.href, "/catalog");
});

test("price chip wording covers open-ended ranges", () => {
  assert.equal(activeFilterChips({ max: "50" })[0].label, "Under $50");
  assert.equal(activeFilterChips({ min: "100" })[0].label, "$100 and up");
});

test("hasActiveFilters ignores sort and page", () => {
  assert.equal(hasActiveFilters({ sort: "newest", page: "3" }), false);
  assert.equal(hasActiveFilters({ availability: "in_stock" }), false);
  assert.equal(hasActiveFilters({ availability: "all" }), true);
  assert.equal(hasActiveFilters({ q: "x" }), true);
});

test("the On sale filter is kept, shown as a chip that removes only itself, and ignored while searching", () => {
  assert.deepEqual(sanitizeCatalogParams({ sale: "1", junk: "x" }), { sale: "1" });
  assert.equal(catalogHref({ brand: "alpha", sale: "1" }), "/catalog?brand=alpha&sale=1");
  const chips = activeFilterChips({ brand: "alpha", sale: "1" });
  const sale = chips.find((chip) => chip.key === "sale");
  assert.equal(sale.label, "On sale");
  assert.equal(sale.href, "/catalog?brand=alpha");
  assert.equal(hasActiveFilters({ sale: "1" }), true);
  assert.equal(hasActiveFilters({ sale: "1", q: "tee" }), true, "the search itself is a filter");
  assert.equal(activeFilterChips({ sale: "1", q: "tee" }).some((chip) => chip.key === "sale"), false, "sale does nothing with a search, so it is not shown");
  assert.equal(hasActiveFilters({ sale: "0" }), false);
});