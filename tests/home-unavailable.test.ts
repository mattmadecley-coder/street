// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit D2 (Home): a failed count must show as "Unavailable", never as 0. The page is a server component that
// cannot be rendered here, so this guards the wiring; the failure semantics of the loaders are tested in data-unavailable.test.ts.
const page = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");

test("Home counts return null on failure and the tiles show Unavailable", () => {
  assert.match(page, /async function count\(path: string\): Promise<number \| null>/);
  assert.match(page, /return null;/);
  assert.match(page, /"Unavailable"/);
  for (const label of ["Active products", "Brands", "Need review", "Pending classification"]) {
    assert.match(page, new RegExp(`label="${label}" value=\\{showCount\\(`), label);
  }
});

test("Home warns when catalog totals or the latest tracking event could not be read", () => {
  assert.match(page, /unavailableParts/);
  assert.match(page, /shown as unavailable, not zero/);
  assert.match(page, /readSiteEvents\(1\)/);
  assert.doesNotMatch(page, /getRecentSiteEvents/);
});
