// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, existsSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

test("F1: lint is configured and its warning baseline cannot grow", () => {
  assert.ok(existsSync(new URL("../eslint.config.mjs", import.meta.url)));
  assert.match(pkg.scripts.lint, /^eslint \. --max-warnings \d+$/);
  assert.ok(pkg.devDependencies.eslint && pkg.devDependencies["eslint-config-next"]);
});

test("F1: CI runs lint", () => {
  assert.ok(/run:\s*npm run lint/.test(ci));
});

test("F1: the lint config keeps the baseline rules as warnings, not errors or off", () => {
  const config = readFileSync(new URL("../eslint.config.mjs", import.meta.url), "utf8");
  for (const rule of ["react-hooks/set-state-in-effect", "react-hooks/purity", "@typescript-eslint/no-explicit-any"]) {
    assert.ok(new RegExp(`"${rule}":\\s*"warn"`).test(config), rule);
  }
});