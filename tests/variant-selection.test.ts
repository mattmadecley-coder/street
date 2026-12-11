// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { autoSelections, missingOptionMessage } from "../lib/variant-selection.ts";

const style = { index: 0, label: "Style", values: ["Black"] };
const size = { index: 1, label: "Size", values: ["S", "M", "L"] };
const color = { index: 0, label: "Color", values: ["Red", "Blue"] };

test("an option with one value is selected for the shopper", () => {
  assert.deepEqual(autoSelections([style, size]), { 0: "Black" });
  assert.deepEqual(autoSelections([color, size]), {});
});

test("the message names exactly what is missing", () => {
  assert.equal(missingOptionMessage([style, size], { 0: "Black" }), "Choose a size to add this item.");
  assert.equal(missingOptionMessage([color, size], {}), "Choose a color and size to add this item.");
  assert.equal(missingOptionMessage([{ index: 0, label: "Option 1", values: ["a", "b"] }, { index: 1, label: "Size", values: ["S", "M"] }, { index: 2, label: "Fit", values: ["x", "y"] }], {}), "Choose an option 1, size and fit to add this item.");
  assert.equal(missingOptionMessage([style, size], { 0: "Black", 1: "M" }), null);
});

test("the picker auto-selects, reserves the message line and no longer says 'saving'", () => {
  const picker = readFileSync(new URL("../components/variant-picker.tsx", import.meta.url), "utf8");
  assert.match(picker, /autoSelections\(groups\)/);
  assert.match(picker, /missingOptionMessage\(groups, effective\)/);
  assert.doesNotMatch(picker, /before saving this item/);
  assert.match(picker, /<p className="variant-help" role="status"/, "the message line is always rendered so the buttons do not move");
  const css = readFileSync(new URL("../app/products/[slug]/product-page.css", import.meta.url), "utf8");
  assert.match(css, /\.variant-selection-needed \{ outline:/, "the red frame is an outline, which does not change layout");
});
