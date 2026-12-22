// @ts-nocheck -- run with npm test.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import * as db from "./fakes/supabase-rest.ts";
import { clearBrandSlugCache } from "../lib/brand-slugs.ts";
import { proxy } from "../proxy.ts";

beforeEach(() => {
  db.__reset();
  db.__table("brands", [{ id: "1", slug: "alpha", is_active: true }]);
  clearBrandSlugCache();
});

const request = (path) => new NextRequest("https://streetdotcom.com" + path);

test("anonymous brand application visitors can open the public form", async () => {
  for (const path of ["/brands/apply", "/brands/apply/", "/brands/apply?from=footer"]) {
    const result = await proxy(request(path));
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("x-middleware-next"), "1");
    assert.equal(result.headers.get("location"), null);
  }
});

test("anonymous admin remains protected; admin login is accessible", async () => {
  for (const path of ["/admin", "/admin/brands", "/admin/brands/apply"]) {
    const result = await proxy(request(path));
    assert.equal(result.status, 307);
    const target = new URL(result.headers.get("location"));
    assert.equal(target.pathname, "/admin/login");
    assert.equal(target.searchParams.get("next"), path);
  }
  assert.equal((await proxy(request("/admin/login"))).headers.get("x-middleware-next"), "1");
});

test("valid brands still pass and unknown brands still receive a real 404", async () => {
  assert.equal((await proxy(request("/brands/alpha"))).headers.get("x-middleware-next"), "1");
  const result = await proxy(request("/brands/does-not-exist"));
  assert.equal(result.status, 404);
  assert.equal(new URL(result.headers.get("x-middleware-rewrite")).pathname, "/404");
});
