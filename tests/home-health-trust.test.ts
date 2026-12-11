// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("admin Home hides period-over-period change when the read was truncated", () => {
  const source = readFileSync("app/admin/page.tsx", "utf8");
  const body = source.slice(source.indexOf("function changeFor"));
  assert.ok(body.indexOf("snapshot.truncated") > -1 && body.indexOf("snapshot.truncated") < body.indexOf("describeChange"));
});

test("brand sync statuses (health 'last successful sync') use a short cache", () => {
  const source = readFileSync("lib/catalog-store.ts", "utf8");
  assert.match(source, /order=started_at\.desc&limit=300", \{ revalidateSeconds: 60 \}/);
});
