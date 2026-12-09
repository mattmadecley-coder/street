// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const actions = readFileSync(new URL("../app/admin/collections/actions.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/admin/collections/page.tsx", import.meta.url), "utf8");

test("F11: an empty collection title goes back to the form with a message, not an error page", () => {
  assert.ok(!actions.includes('throw new Error("Title is required.")'));
  assert.ok(actions.includes('redirect("/admin/collections?error=title")'));
  assert.ok(page.includes('error === "title"'));
  assert.ok(page.includes("Enter a title for the new collection."));
});