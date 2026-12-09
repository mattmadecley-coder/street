// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Guard for audit item D3: ids that come from admin forms must be UUID-checked before they reach a query string.
const source = readFileSync(new URL("../app/admin/fit-wars/actions.ts", import.meta.url), "utf8");

test("fit-wars actions never read an *_id form field without UUID validation", () => {
  const raw = source.match(/String\(formData\.get\("[a-z_]*_id"\)[^)]*\)\.trim\(\)/g) ?? [];
  assert.equal(raw.length, 0, `unexpected raw id reads: ${raw.join(" | ")}`);
  assert.match(source, /function requiredId/);
  assert.match(source, /function optionalId/);
  for (const name of ["outfit_id", "matchup_id", "commentary_id"]) {
    assert.match(source, new RegExp(`optionalId\\(formData, "${name}"\\)`), name);
  }
});
