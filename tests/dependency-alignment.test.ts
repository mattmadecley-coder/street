// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const all = { ...pkg.dependencies, ...pkg.devDependencies };
const minor = (version) => String(version).replace(/^[^0-9]*/, "").split(".").slice(0, 2).join(".");

test("F11: React type packages match the React minor version", () => {
  assert.equal(minor(all["@types/react"]), minor(all["react"]), "@types/react must match react's major.minor");
  assert.equal(minor(all["@types/react-dom"]), minor(all["react-dom"]), "@types/react-dom must match react-dom's major.minor");
});

test("F11: react and react-dom are the same version", () => {
  assert.equal(all["react"], all["react-dom"]);
});