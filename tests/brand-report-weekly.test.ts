// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { lastWeekEnd, weekStartFor, lastMonthEnd, monthStartFor, isBounced, renderBrandReport, reportSubject, buildBrandReport, runWeeklyBrandReports, runMonthlyBrandReports, BOUNCE_ERROR } from "../lib/brand-report.ts";

const BRAND = { id: "40000000-0000-4000-8000-000000000001", slug: "acme", name: "Acme" };
const TOKEN = "50000000-0000-4000-8000-000000000001";
const stats = { date: "2026-10-11", periodStart: "2026-10-05", weekly: true, clicks: 3, shoppers: 2, productViews: 9, impressions: 40, allTimeClicks: 3, products: [] };

function seed({ contact = {} } = {}) {
  db.__reset();
  process.env.BRAND_REPORTS_MAILING_ADDRESS = "1 Main St, Town, ST 00000";
  db.__table("brands", [BRAND]);
  db.__table("brand_contacts", [{ brand_id: BRAND.id, contact_email: "hi@acme.com", reports_opted_out_at: null, report_token: TOKEN, email_bounced_at: null, bounced_email: null, bounce_reason: null, ...contact }]);
  db.__table("brand_report_emails");
  db.__table("products");
  db.__table("site_events");
  // Two shoppers clicked through to Acme on Wednesday 2026-10-07 (Eastern).
  db.__table("outbound_clicks", [
    { id: "a", brand_slug: "acme", product_id: null, product_slug: null, product_title: null, product_price: null, anonymous_user_id: "u1", excluded: false, created_at: "2026-10-07T16:00:00Z" },
    { id: "b", brand_slug: "acme", product_id: null, product_slug: null, product_title: null, product_price: null, anonymous_user_id: "u2", excluded: false, created_at: "2026-10-07T17:00:00Z" },
  ]);
}

beforeEach(() => seed());

test("last week ends on the most recent finished Sunday and starts six days earlier", () => {
  // Monday 2026-10-12 morning Eastern: last week is Oct 5 - Oct 11.
  assert.equal(lastWeekEnd(new Date("2026-10-12T13:00:00Z")), "2026-10-11");
  // Sunday itself is not finished yet: still the week before.
  assert.equal(lastWeekEnd(new Date("2026-10-11T16:00:00Z")), "2026-10-04");
  assert.equal(lastWeekEnd(new Date("2026-10-16T16:00:00Z")), "2026-10-11");
  assert.equal(weekStartFor("2026-10-11"), "2026-10-05");
});

test("last month uses the full prior Eastern calendar month", () => {
  assert.equal(lastMonthEnd(new Date("2026-11-19T16:00:00Z")), "2026-10-31");
  assert.equal(lastMonthEnd(new Date("2026-01-01T16:00:00Z")), "2025-12-31");
  assert.equal(monthStartFor("2026-10-31"), "2026-10-01");
});

test("a weekly report is labelled as last week", () => {
  assert.equal(reportSubject({ brand: BRAND, stats }), "Acme got 2 shoppers from Street last week");
  const out = renderBrandReport({ brand: BRAND, stats, isFirst: false, unsubscribeUrl: "https://x/u", mailingAddress: "1 Main St" });
  assert.match(out.html, /Weekly report/);
  assert.match(out.html, /We sent 2 shoppers to Acme last week\./);
  assert.doesNotMatch(out.html, /Daily report/);
});

test("a bounce only blocks the address that bounced", () => {
  assert.equal(isBounced({ contact_email: "hi@acme.com", email_bounced_at: "2026-10-12T10:00:00Z", bounced_email: "HI@acme.com" }), true);
  assert.equal(isBounced({ contact_email: "new@acme.com", email_bounced_at: "2026-10-12T10:00:00Z", bounced_email: "hi@acme.com" }), false);
  assert.equal(isBounced({ contact_email: "hi@acme.com", email_bounced_at: null, bounced_email: null }), false);
});

test("the weekly job builds a draft for a brand with traffic that week", async () => {
  const result = await runWeeklyBrandReports("2026-10-11");
  assert.equal(result.drafts, 1);
  const [row] = db.__rows("brand_report_emails");
  assert.equal(row.kind, "weekly");
  assert.equal(row.report_date, "2026-10-11");
  assert.equal(row.period_start, "2026-10-05");
  assert.equal(row.status, "draft");
  assert.equal(row.stats.shoppers, 2);
});

test("the monthly job builds one prior-calendar-month draft for a brand with traffic", async () => {
  const result = await runMonthlyBrandReports("2026-10-31");
  assert.equal(result.drafts, 1);
  const [row] = db.__rows("brand_report_emails");
  assert.equal(row.kind, "monthly");
  assert.equal(row.report_date, "2026-10-31");
  assert.equal(row.period_start, "2026-10-01");
  assert.equal(row.status, "draft");
});

test("a brand whose address bounced is held, not drafted", async () => {
  seed({ contact: { email_bounced_at: "2026-10-05T10:00:00Z", bounced_email: "hi@acme.com", bounce_reason: "mailbox full" } });
  const result = await runWeeklyBrandReports("2026-10-11");
  assert.equal(result.drafts, 0);
  assert.equal(result.skipped, 1);
  const [row] = db.__rows("brand_report_emails");
  assert.equal(row.status, "skipped");
  assert.equal(row.error, BOUNCE_ERROR);
});

test("a new address for a bounced brand is treated as healthy again", async () => {
  seed({ contact: { contact_email: "new@acme.com", email_bounced_at: "2026-10-05T10:00:00Z", bounced_email: "hi@acme.com" } });
  const row = await buildBrandReport(BRAND, "2026-10-11", "weekly", "2026-10-05");
  assert.equal(row.status, "draft");
  assert.equal(row.to_email, "new@acme.com");
});
