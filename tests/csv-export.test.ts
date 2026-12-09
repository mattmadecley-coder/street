// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { csv, csvCell, countOutboundByProduct } from "../lib/csv-export.ts";

test("csvCell: quotes and escapes ordinary text", () => {
  assert.equal(csvCell("hello"), '"hello"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(undefined), '""');
  assert.equal(csvCell({ a: 1 }), '"{""a"":1}"');
});

test("csvCell: text that a spreadsheet would run as a formula is neutralized", () => {
  for (const hostile of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", '=HYPERLINK("http://evil","x")', "\tcmd", "\rcmd"]) {
    const cell = csvCell(hostile);
    assert.ok(cell.startsWith(`"'`), `not neutralized: ${JSON.stringify(hostile)} -> ${cell}`);
  }
  assert.equal(csvCell("=1+1"), `"'=1+1"`);
});

test("csvCell: real numbers and booleans are not changed, negative numbers stay numbers", () => {
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell(0.25), '"0.25"');
  assert.equal(csvCell(true), '"true"');
});

test("csvCell: text that merely contains these characters is left alone", () => {
  assert.equal(csvCell("a=b"), '"a=b"');
  assert.equal(csvCell("nike air-max"), '"nike air-max"');
  assert.equal(csvCell("/catalog?q=-x"), '"/catalog?q=-x"');
});

test("csv: header and rows", () => {
  const out = csv(["a", "b"], [[1, "=x"], ["y", null]]);
  assert.deepEqual(out.split("\n"), ['"a","b"', '"1","\'=x"', '"y",""']);
});

test("countOutboundByProduct: counts per product id and skips clicks with no product id", () => {
  const counts = countOutboundByProduct([
    { product_id: "p1" },
    { product_id: "p1" },
    { product_id: "p2" },
    { product_id: null },
  ]);
  assert.equal(counts.get("p1"), 2);
  assert.equal(counts.get("p2"), 1);
  assert.equal(counts.has("p3"), false);
  assert.equal(counts.size, 2);
});
