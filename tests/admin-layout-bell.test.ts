// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const layout = readFileSync(new URL("../app/admin/layout.tsx", import.meta.url), "utf8");

test("E1: the alerts bell (which runs the alert check) is only built for a signed-in admin", () => {
  const bell = layout.slice(layout.indexOf("bell={"));
  assert.ok(/principal\s*\?/.test(bell), "bell must be conditional on principal");
  assert.ok(bell.indexOf("principal") < bell.indexOf("<AlertsBell"), "the principal check comes before the bell element");
  assert.ok(/:\s*null/.test(bell), "signed-out visitors get no bell");
});

test("E1: the login page itself does not import alert code", () => {
  const login = readFileSync(new URL("../app/admin/login/page.tsx", import.meta.url), "utf8");
  assert.ok(!login.includes("admin-alerts"));
});