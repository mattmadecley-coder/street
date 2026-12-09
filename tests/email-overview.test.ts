// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import * as db from "./fakes/supabase-rest.ts";
import { loadEmailOverviewData } from "../lib/email-overview.ts";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const contact = (i, over = {}) => ({ id: `c${i}`, status: "subscribed", phone: null, source: "popup", device_type: "mobile", emails_sent: 0, open_count: 0, click_count: 0, created_at: new Date(NOW - i * 60_000).toISOString(), ...over });

beforeEach(() => {
  db.__reset();
  db.__table("email_contacts", Array.from({ length: 2500 }, (_, i) => contact(i)));
  db.__table("email_popup_events", [
    { type: "shown", created_at: new Date(NOW - 1000).toISOString() },
    { type: "shown", created_at: new Date(NOW - 2000).toISOString() },
    { type: "email_submitted", created_at: new Date(NOW - 3000).toISOString() },
    { type: "shown", created_at: new Date(NOW - 40 * 86_400_000).toISOString() },
  ]);
  db.__table("brand_report_emails", [
    { status: "sent", open_count: 2, first_clicked_at: null, created_at: "2026-12-01" },
    { status: "sent", open_count: 0, first_clicked_at: "2026-12-02", created_at: "2026-12-02" },
    { status: "failed", open_count: 0, first_clicked_at: null, created_at: "2026-12-03" },
  ]);
});

test("D5: all contacts are loaded past the 1,000-row database cap (the old single read stopped at 1,000)", async () => {
  const unpaged = await db.supabaseRest("email_contacts?select=status&limit=10000");
  assert.equal(unpaged.length, db.LIVE_MAX_ROWS, "an unpaged read is cut at the live cap");
  const { contacts, failed, truncated } = await loadEmailOverviewData(NOW);
  assert.equal(failed, false);
  assert.equal(truncated, false);
  assert.equal(contacts.length, 2500);
});

test("D5: popup events keep the 30-day window and brand emails keep only sent", async () => {
  const { popup, brandEmails } = await loadEmailOverviewData(NOW);
  assert.equal(popup.length, 3, "the 40-day-old event is outside the window");
  assert.equal(brandEmails.length, 2);
});

test("D5: a failed read is reported and the other reads still load", async () => {
  db.__drop("email_popup_events");
  const result = await loadEmailOverviewData(NOW);
  assert.equal(result.failed, true);
  assert.equal(result.popup.length, 0);
  assert.equal(result.contacts.length, 2500);
});

test("D5: source guard: the overview page uses the paged loader and warns on failure", () => {
  const page = readFileSync(new URL("../app/admin/email/page.tsx", import.meta.url), "utf8");
  assert.ok(!page.includes("supabaseRest"));
  assert.ok(page.includes("loadEmailOverviewData"));
  assert.ok(page.includes("dataFailed"));
});