// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import * as db from "./fakes/supabase-rest.ts";
import { brandsToStopSelling, stopSellingBrands } from "../lib/admin-commerce.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const brand = (id, slug, name, resale_enabled = true) => ({ id, slug, name, resale_enabled });
const status = (lastStatus, lastFailureKind = null) => ({ lastStatus, lastFailureKind });

test("only brands still on sale whose latest update failed are suggested, closed stores first", () => {
  const brands = [brand(A, "zed", "Zed"), brand(B, "alpha", "Alpha"), brand(C, "gone", "Gone", false), brand("4", "fine", "Fine"), brand("5", "new", "New")];
  const statuses = new Map([
    ["zed", status("failed", "protected_storefront")],
    ["alpha", status("failed", "error")],
    ["gone", status("failed", "error")],
    ["fine", status("success")],
  ]);
  const result = brandsToStopSelling(brands, statuses);
  assert.deepEqual(result.map((b) => [b.name, b.reason]), [["Zed", "closed"], ["Alpha", "failed"]]);
});

test("a brand with no import history is left alone", () => {
  assert.deepEqual(brandsToStopSelling([brand(A, "x", "X")], new Map()), []);
});

test("stopping brands switches them off, returns their names, and ignores anything that is not a brand id", async () => {
  db.__reset();
  db.__table("brands", [
    { id: A, slug: "zed", name: "Zed", resale_enabled: true },
    { id: B, slug: "alpha", name: "Alpha", resale_enabled: true },
    { id: C, slug: "keep", name: "Keep", resale_enabled: true },
  ]);
  const names = await stopSellingBrands([A, B, "not-an-id", "1; drop table brands"]);
  assert.deepEqual(names.sort(), ["Alpha", "Zed"]);
  const rows = db.__rows("brands");
  assert.equal(rows.find((r) => r.id === A).resale_enabled, false);
  assert.equal(rows.find((r) => r.id === B).resale_enabled, false);
  assert.equal(rows.find((r) => r.id === C).resale_enabled, true);
  assert.deepEqual(await stopSellingBrands(["nope"]), []);
});
