import assert from "node:assert/strict";
import test from "node:test";
import { applyMarkup, applyMarkupOptional, DEFAULT_MARKUP_PCT, markupPct, resolveStreetPrice, streetPrices } from "@/lib/pricing";

test("applies 20% markup rounded to the nearest cent", () => {
  assert.equal(applyMarkup(110), 132);
  assert.equal(applyMarkup(140), 168);
  assert.equal(applyMarkup(19.99), 23.99);
  assert.equal(applyMarkup(0.01), 0.01);
  assert.equal(applyMarkup(33.33), 40);
});

test("keeps zero, negative and invalid prices at zero and missing compare-at as undefined", () => {
  assert.equal(applyMarkup(0), 0);
  assert.equal(applyMarkup(-5), 0);
  assert.equal(applyMarkup(Number.NaN), 0);
  assert.equal(applyMarkupOptional(undefined), undefined);
  assert.equal(applyMarkupOptional(null), undefined);
  assert.equal(applyMarkupOptional(50), 60);
});

test("markup is derived, not stored: applying it to a brand price twice would differ, so mappers must apply it once", () => {
  assert.notEqual(applyMarkup(applyMarkup(100)), applyMarkup(100));
  assert.equal(applyMarkup(100, 0), 100);
});

test("markup percent comes from STREET_MARKUP_PCT and falls back to the default on bad values", () => {
  const original = process.env.STREET_MARKUP_PCT;
  try {
    delete process.env.STREET_MARKUP_PCT;
    assert.equal(markupPct(), DEFAULT_MARKUP_PCT);
    process.env.STREET_MARKUP_PCT = "25";
    assert.equal(markupPct(), 25);
    assert.equal(applyMarkup(100), 125);
    for (const bad of ["abc", "-1", "500", ""]) {
      process.env.STREET_MARKUP_PCT = bad;
      assert.equal(markupPct(), DEFAULT_MARKUP_PCT, bad);
    }
  } finally {
    if (original === undefined) delete process.env.STREET_MARKUP_PCT;
    else process.env.STREET_MARKUP_PCT = original;
  }
});

test("per-item price beats brand markup beats global markup", () => {
  assert.equal(resolveStreetPrice({ brandPrice: 100, globalPct: 20 }), 120);
  assert.equal(resolveStreetPrice({ brandPrice: 100, brandPct: 30, globalPct: 20 }), 130);
  assert.equal(resolveStreetPrice({ brandPrice: 100, brandPct: 0, globalPct: 20 }), 100);
  assert.equal(resolveStreetPrice({ brandPrice: 100, override: 149.999, brandPct: 30, globalPct: 20 }), 150);
  assert.equal(resolveStreetPrice({ brandPrice: 100, override: 89.5, globalPct: 20 }), 89.5);
  assert.equal(resolveStreetPrice({ brandPrice: 100, override: 0, globalPct: 20 }), 120, "a zero override is ignored");
  assert.equal(resolveStreetPrice({ brandPrice: 100, override: null, brandPct: null, globalPct: 20 }), 120);
});

test("streetPrices reads the stored Street price and keeps the brand price for purchasing", () => {
  const stored = streetPrices({ price: "100.00", compare_at_price: "150.00", street_price: "131.50", street_compare_at_price: "180.00" });
  assert.deepEqual(stored, { price: 131.5, compareAtPrice: 180, brandPrice: 100, brandCompareAtPrice: 150 });
  const noSale = streetPrices({ price: 100, compare_at_price: null, street_price: 120, street_compare_at_price: null });
  assert.equal(noSale.compareAtPrice, undefined);
  assert.equal(noSale.brandCompareAtPrice, undefined);
});

test("rows without a stored Street price fall back to the global markup and only show a compare-at above the price", () => {
  assert.deepEqual(streetPrices({ price: 100 }), { price: 120, compareAtPrice: undefined, brandPrice: 100, brandCompareAtPrice: undefined });
  assert.equal(streetPrices({ price: 100, compare_at_price: 150 }).compareAtPrice, 180);
  assert.equal(streetPrices({ price: 100, compare_at_price: 80 }).compareAtPrice, undefined, "a compare-at below the price is not a sale");
});