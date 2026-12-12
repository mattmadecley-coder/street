// @ts-nocheck -- run with `npm test`. Pure text tidying for product names and descriptions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanDescription, cleanTitle, decodeEntities, fixCase } from "../lib/product-text.ts";

test("entities become the characters they stand for, and unknown ones are left alone", () => {
  assert.equal(decodeEntities("Rock &amp; Roll"), "Rock & Roll");
  assert.equal(decodeEntities("It&#39;s &#x27;fine&#x27;"), "It's 'fine'");
  assert.equal(decodeEntities("A&nbsp;B &ndash; C"), "A B – C");
  assert.equal(decodeEntities("&madeup; &#1;"), "&madeup; &#1;");
});

test("a title that only repeats the brand loses the repeat", () => {
  assert.equal(cleanTitle("Roxie Tank White - REVICE DENIM", "Revice Denim"), "Roxie Tank White");
  assert.equal(cleanTitle("MOOJIMOOJI - MOOJIMOOJI", "MOOJIMOOJI"), "MOOJIMOOJI");
  assert.equal(cleanTitle("Heart Keychain | Cold Culture Worldwide", "Cold Culture Worldwide"), "Heart Keychain");
});

test("a title that is only the brand name stays as it is", () => {
  assert.equal(cleanTitle("Vicinity", "Vicinity"), "Vicinity");
});

test("shouting becomes Title Case, mixed case is respected", () => {
  assert.equal(fixCase("FALLEN STUDDED HOODIE"), "Fallen Studded Hoodie");
  assert.equal(fixCase("fallen studded hoodie"), "Fallen Studded Hoodie");
  assert.equal(fixCase("Fallen Studded HOODIE"), "Fallen Studded HOODIE");
  assert.equal(fixCase("NYC"), "NYC");
  assert.equal(fixCase("TEE OF THE YEAR"), "Tee of the Year");
  assert.equal(cleanTitle("T-SHIRT SUNFLOWER", "Vicinity"), "T-Shirt Sunflower");
});

test("entities and spacing in a title are tidied, and nothing ever comes back empty", () => {
  assert.equal(cleanTitle("  Rock &amp;   Roll Tee ", ""), "Rock & Roll Tee");
  assert.equal(cleanTitle("", "Brand"), "");
  assert.equal(cleanTitle("   ", "Brand"), "");
});

test("descriptions lose tags and entities and keep their paragraphs", () => {
  assert.equal(cleanDescription("<p>Heavy cotton &amp; loose fit.</p><p>Wash cold.</p>"), "Heavy cotton & loose fit.\nWash cold.");
  assert.equal(cleanDescription("Line one<br>Line two"), "Line one\nLine two");
  assert.equal(cleanDescription("   "), "");
});

test("a double possessive is fixed", () => {
  assert.equal(cleanDescription("Studios's first drop"), "Studios’ first drop");
  assert.equal(cleanDescription("It's the brand's best"), "It's the brand's best");
});
