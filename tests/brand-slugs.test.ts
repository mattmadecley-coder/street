// @ts-nocheck -- run with `npm test`. Which brand addresses are real, so unknown ones can return a true 404.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { brandSlugFromPath, clearBrandSlugCache, isUnknownBrand, knownBrandSlugs } from "../lib/brand-slugs.ts";

beforeEach(() => {
  db.__reset();
  db.__table("brands", [
    { id: "1", slug: "alpha", is_active: true },
    { id: "2", slug: "beta", is_active: true },
    { id: "3", slug: "gone", is_active: false },
  ]);
  clearBrandSlugCache();
});

test("only a single brand address is checked; the directory, the apply page and deeper paths are not", () => {
  assert.equal(brandSlugFromPath("/brands/alpha"), "alpha");
  assert.equal(brandSlugFromPath("/brands/alpha/"), "alpha");
  assert.equal(brandSlugFromPath("/brands"), null);
  assert.equal(brandSlugFromPath("/brands/apply"), null);
  assert.equal(brandSlugFromPath("/brands/alpha/extra"), null);
  assert.equal(brandSlugFromPath("/products/alpha"), null);
  assert.equal(brandSlugFromPath("/brands/%E0%A4%A"), null, "a broken address is left for the page to handle");
});

test("a brand we have is known, one we do not (or that was turned off) is unknown", async () => {
  assert.equal(await isUnknownBrand("alpha"), false);
  assert.equal(await isUnknownBrand("beta"), false);
  assert.equal(await isUnknownBrand("not-a-brand"), true);
  assert.equal(await isUnknownBrand("gone"), true);
});

test("if the brand list cannot be read nothing is blocked", async () => {
  db.__fail("brands", new Error("connection refused"));
  assert.equal(await knownBrandSlugs(), null);
  assert.equal(await isUnknownBrand("alpha"), false);
  assert.equal(await isUnknownBrand("not-a-brand"), false);
});

test("the last good list is kept for a while if a later read fails", async () => {
  assert.equal((await knownBrandSlugs(1_000)).has("alpha"), true);
  db.__fail("brands", new Error("connection refused"));
  assert.equal((await knownBrandSlugs(1_000 + 6 * 60_000)).has("alpha"), true, "stale list beats no list");
});