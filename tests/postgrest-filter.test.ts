// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { eq, inList, pgValue } from "../lib/postgrest-filter.ts";

const params = (query: string) => new URLSearchParams(query);

test("pgValue and eq cannot add or end query parameters", () => {
  for (const hostile of ["x&status=neq.sent", "x#frag", "a b", "50%", "x&select=*", "é&"]) {
    const part = eq("id", hostile);
    assert.equal([...params(part).keys()].length, 1, part);
    assert.equal(params(part).get("id"), `eq.${hostile}`, part);
  }
  assert.equal(pgValue(42), "42");
  assert.equal(pgValue(true), "true");
  assert.equal(eq("brand_slug", "acme"), "brand_slug=eq.acme");
});

test("column names are checked", () => {
  assert.throws(() => eq("id&x", "1"), /Invalid column/);
  assert.throws(() => inList("a b", ["1"]), /Invalid column/);
});

test("inList quotes and encodes every value, so commas, quotes and parentheses stay data", () => {
  assert.equal(inList("slug", ["a", "b"]), 'slug=in.("a","b")');
  const part = inList("slug", ['x"),slug=neq.(', "a,b", "c&d=e", "back\\slash"]);
  assert.equal([...params(part).keys()].length, 1, part);
  assert.equal(params(part).get("slug"), 'in.("x\\"),slug=neq.(","a,b","c&d=e","back\\\\slash")');
  assert.equal(inList("slug", []), "slug=in.()");
});

beforeEach(() => db.__reset());

test("a raw value smuggles a second filter; the helper turns the same text into plain data (through the same fake the app tests use)", async () => {
  db.__table("t", [{ id: "1", status: "sent" }, { id: "2", status: "draft" }]);
  const wide = await db.supabaseRest(`t?id=eq.${"1&status=neq.zzz"}`);
  assert.equal(wide.length, 1, "raw value: the smuggled `status=neq.zzz` is honored as a second filter (this is the hole)");
  const safe = await db.supabaseRest(`t?${eq("id", "1&status=neq.zzz")}`);
  assert.equal(safe.length, 0);
  assert.equal((await db.supabaseRest(`t?${eq("id", "2")}`)).length, 1);
});
