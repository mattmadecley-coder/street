// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { taxonomySuggestions } from "../lib/taxonomy-suggest.ts";

test("a single letter or nothing gives no category suggestions", () => {
  assert.deepEqual(taxonomySuggestions(""), []);
  assert.deepEqual(taxonomySuggestions("h"), []);
});

test("singular and plural both find the category", () => {
  const singular = taxonomySuggestions("hoodie");
  const plural = taxonomySuggestions("hoodies");
  assert.ok(singular.length > 0);
  assert.equal(singular[0].label.toLowerCase().startsWith("hoodie"), true);
  assert.equal(plural[0].href, singular[0].href);
  assert.ok(singular[0].href.startsWith("/catalog?group="));
});

test("categories Street does not sell never show up", () => {
  for (const word of ["gift", "furniture", "rug"]) {
    for (const suggestion of taxonomySuggestions(word, 10)) {
      assert.ok(!/Gift Cards|Furniture|Rugs/.test(decodeURIComponent(suggestion.href)), suggestion.href);
    }
  }
});

test("the limit is respected and links are not repeated", () => {
  const list = taxonomySuggestions("s", 3);
  assert.deepEqual(list, []); // one letter is too short
  const several = taxonomySuggestions("shirt", 2);
  assert.ok(several.length <= 2);
  assert.equal(new Set(several.map((entry) => entry.href)).size, several.length);
});
