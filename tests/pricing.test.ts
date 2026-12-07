import assert from "node:assert/strict";
import test from "node:test";
import { applyMarkup, applyMarkupOptional, brandPriceBound, DEFAULT_MARKUP_PCT, markupPct } from "@/lib/pricing";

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

test("price filter bounds convert to brand prices that agree exactly with displayed prices", () => {
  const prices = Array.from({ length: 4000 }, (_, i) => (i + 1) / 100);
  for (const bound of [10, 50, 99.99, 132, 168, 250.5]) {
    const lo = brandPriceBound(bound, "min");
    const hi = brandPriceBound(bound, "max");
    for (const p of prices) {
      const shown = applyMarkup(p);
      assert.equal(p >= lo, shown >= bound, `min bound ${bound} price ${p}`);
      assert.equal(p <= hi, shown <= bound, `max bound ${bound} price ${p}`);
    }
  }
});

test("a $110 brand price passes a $120-$140 shopper filter at $132", () => {
  assert.ok(110 >= brandPriceBound(120, "min") && 110 <= brandPriceBound(140, "max"));
  assert.ok(!(100 >= brandPriceBound(120, "min") && 100 <= brandPriceBound(130, "max") && applyMarkup(100) > 130));
});
