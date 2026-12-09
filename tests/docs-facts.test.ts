// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { REQUEUE_CAP } from "../lib/classification-requeue.ts";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const DOCS = ["docs/RUNBOOK.md", "docs/ARCHITECTURE.md", "docs/DATA-DICTIONARY.md", "docs/DEVELOPER-ONBOARDING.md"];

function migrationTables() {
  const tables = new Set();
  for (const file of readdirSync(new URL("supabase/migrations/", root))) {
    if (!file.endsWith(".sql")) continue;
    for (const match of read(`supabase/migrations/${file}`).matchAll(/create table(?: if not exists)? (?:public\.)?([a-z_][a-z0-9_]*)/gi)) tables.add(match[1].toLowerCase());
  }
  return tables;
}

test("F4: the four buyer docs exist and are not empty", () => {
  for (const doc of DOCS) assert.ok(existsSync(new URL(doc, root)), `${doc} is missing`);
  for (const doc of DOCS) assert.ok(read(doc).length > 500, `${doc} is too short`);
});

test("F4: the data dictionary lists exactly the tables the migrations create", () => {
  const listed = new Set();
  for (const line of read("docs/DATA-DICTIONARY.md").split("\n")) {
    if (!line.startsWith("- `")) continue;
    for (const match of line.matchAll(/`([a-z][a-z0-9_]*)`/g)) listed.add(match[1]);
  }
  const actual = migrationTables();
  assert.deepEqual([...actual].filter((name) => !listed.has(name)).sort(), [], "tables missing from the dictionary");
  assert.deepEqual([...listed].filter((name) => !actual.has(name)).sort(), [], "dictionary names a table no migration creates");
});

test("F4: every file path the docs point to exists", () => {
  for (const doc of DOCS) {
    for (const match of read(doc).matchAll(/`((?:lib|app|docs|tests|supabase)\/[A-Za-z0-9_./\[\]-]+\.(?:ts|tsx|md))`|`(proxy\.ts)`/g)) {
      const path = match[1] ?? match[2];
      assert.ok(existsSync(new URL(path, root)), `${doc} points to ${path}, which does not exist`);
    }
  }
});

test("F4: the single-instance list names only real files and covers the in-memory throttle", () => {
  const text = read("docs/ARCHITECTURE.md");
  for (const file of ["lib/email-marketing.ts", "lib/bot-guard.ts", "lib/one-time-secrets.ts", "lib/shared-result.ts"]) {
    assert.ok(text.includes(file), `ARCHITECTURE.md should mention ${file}`);
    assert.match(read(file), /new Map|let [a-zA-Z]+: .*\| null|globalThis/, `${file} no longer keeps in-process state; update the doc`);
  }
});

test("F4: the documented 'login rate limit fails open' is still true", () => {
  const source = read("lib/admin-auth.ts");
  const body = source.slice(source.indexOf("export async function checkLoginRateLimit"), source.indexOf("async function bumpBucket"));
  assert.match(body, /catch \{\s*return \{ locked: false \};/, "the catch branch no longer fails open; update docs/RUNBOOK.md");
  assert.match(read("docs/RUNBOOK.md"), /fails open/);
});

test("F4: the runbook states the real re-queue cap", () => {
  assert.match(read("docs/RUNBOOK.md"), new RegExp(`at most ${REQUEUE_CAP} products per click`));
});
