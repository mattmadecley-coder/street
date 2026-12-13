// @ts-nocheck -- run with `npm test`. Where orders came from, from the campaign tags saved on each order.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { loadOrderSources, loadOrderSource, rollupOrderSources, sourceDetail, sourceLabel, UNKNOWN_SOURCE } from "../lib/order-sources.ts";

beforeEach(() => {
  db.__reset();
  db.__table("orders", [
    { id: "11111111-1111-4111-8111-111111111111", status: "paid", is_test: false, paid_at: "2026-12-10T12:00:00.000Z", total_cents: 12000, utm_source: "Instagram", utm_medium: "paid social", utm_campaign: "Spring Drop" },
    { id: "22222222-2222-4222-8222-222222222222", status: "paid", is_test: false, paid_at: "2026-12-10T13:00:00.000Z", total_cents: 8000, utm_source: "instagram", utm_medium: "paid social", utm_campaign: null },
    { id: "33333333-3333-4333-8333-333333333333", status: "paid", is_test: false, paid_at: "2026-12-11T09:00:00.000Z", total_cents: 5000, utm_source: null, utm_medium: null, utm_campaign: null },
    { id: "44444444-4444-4444-8444-444444444444", status: "paid", is_test: true, paid_at: "2026-12-10T14:00:00.000Z", total_cents: 99999, utm_source: "google", utm_medium: "cpc", utm_campaign: null },
    { id: "55555555-5555-4555-8555-555555555555", status: "pending", is_test: false, paid_at: null, total_cents: 7000, utm_source: "tiktok", utm_medium: null, utm_campaign: null },
    { id: "66666666-6666-4666-8666-666666666666", status: "paid", is_test: false, paid_at: "2026-11-01T09:00:00.000Z", total_cents: 3000, utm_source: "google", utm_medium: "cpc", utm_campaign: null },
  ]);
});

test("a label is the source and medium in lower case, or 'Direct or unknown'", () => {
  assert.equal(sourceLabel({ utm_source: " Instagram ", utm_medium: "Paid  Social" }), "instagram / paid social");
  assert.equal(sourceLabel({ utm_source: "newsletter", utm_medium: null }), "newsletter");
  assert.equal(sourceLabel({ utm_source: null, utm_medium: "email" }), UNKNOWN_SOURCE);
  assert.equal(sourceLabel({}), UNKNOWN_SOURCE);
});

test("the order page line shows the campaign too, and nothing when the link had no tags", () => {
  assert.equal(sourceDetail({ utm_source: "instagram", utm_medium: "paid social", utm_campaign: "Spring Drop" }), "instagram / paid social / campaign: spring drop");
  assert.equal(sourceDetail({ utm_source: "instagram" }), "instagram");
  assert.equal(sourceDetail({ utm_campaign: "spring" }), "campaign: spring");
  assert.equal(sourceDetail({}), null);
});

test("sources are added up by orders and sales, biggest first", () => {
  const totals = rollupOrderSources([
    { utm_source: "instagram", utm_medium: "paid social", total_cents: 12000 },
    { utm_source: "Instagram", utm_medium: "Paid Social", total_cents: 8000 },
    { total_cents: 5000 },
    { utm_source: "google", utm_medium: "cpc", total_cents: 30000 },
  ]);
  assert.deepEqual(totals.map((t) => [t.source, t.orders, t.salesCents]), [["google / cpc", 1, 30000], ["instagram / paid social", 2, 20000], [UNKNOWN_SOURCE, 1, 5000]]);
});

test("the report counts paid, non-test orders inside the dates only", async () => {
  const totals = await loadOrderSources(Date.parse("2026-12-10T00:00:00.000Z"), Date.parse("2026-12-12T00:00:00.000Z"));
  assert.deepEqual(totals.map((t) => [t.source, t.orders, t.salesCents]), [["instagram / paid social", 2, 20000], [UNKNOWN_SOURCE, 1, 5000]]);
});

test("a source that cannot be read is reported as missing, not zero", async () => {
  db.__fail("orders", new Error("connection refused"));
  assert.equal(await loadOrderSources(0, Date.now()), null);
  assert.equal(await loadOrderSource("11111111-1111-4111-8111-111111111111"), null);
  assert.equal(await loadOrderSource("not-an-id"), null);
});

test("one order's source is read by id", async () => {
  const row = await loadOrderSource("11111111-1111-4111-8111-111111111111");
  assert.equal(sourceDetail(row), "instagram / paid social / campaign: spring drop");
});