// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import * as db from "./fakes/supabase-rest.ts";
import { loadCampaignListStats } from "../lib/email-campaigns.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const EMPTY = "33333333-3333-4333-8333-333333333333";

function send(campaign_id, over = {}) {
  return { campaign_id, status: "sent", delivered_at: null, first_opened_at: null, open_count: 0, click_count: 0, ...over };
}

// The old page computed these figures row by row; this is that exact logic, kept as the reference.
function oldWay(rows) {
  const out = new Map();
  for (const row of rows.filter((r) => r.status === "sent")) {
    const entry = out.get(row.campaign_id) ?? { sent: 0, opened: 0, clicked: 0 };
    entry.sent += 1;
    if (row.first_opened_at || row.open_count > 0 || row.click_count > 0) entry.opened += 1;
    if (row.click_count > 0) entry.clicked += 1;
    out.set(row.campaign_id, entry);
  }
  return out;
}

beforeEach(() => {
  db.__reset();
  db.__table("email_campaign_sends", [
    send(A), send(A, { first_opened_at: "2026-12-01" }), send(A, { open_count: 2 }), send(A, { click_count: 1 }),
    send(A, { status: "failed", click_count: 9 }), send(A, { status: "queued", open_count: 9 }),
    send(B, { click_count: 3, open_count: 3, first_opened_at: "2026-12-02" }), send(B),
  ]);
});

test("D5: campaign list stats equal the old row-by-row figures", async () => {
  const { stats, failed } = await loadCampaignListStats([A, B, EMPTY]);
  assert.equal(failed, false);
  const expected = oldWay(db.__rows("email_campaign_sends"));
  assert.deepEqual(Object.fromEntries(stats), Object.fromEntries(expected));
  assert.deepEqual(stats.get(A), { sent: 4, opened: 3, clicked: 1 });
  assert.equal(stats.has(EMPTY), false, "campaigns without sent rows stay out (the page shows a dash)");
});

test("D5: a failed read is reported, not turned into zeros", async () => {
  db.__drop("email_campaign_sends");
  const { stats, failed } = await loadCampaignListStats([A]);
  assert.equal(failed, true);
  assert.equal(stats.size, 0);
});

test("D5: more campaigns than one batch are all counted", async () => {
  const ids = Array.from({ length: 19 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  db.__push("email_campaign_sends", send(ids[17]));
  const { stats } = await loadCampaignListStats([A, ...ids]);
  assert.equal(stats.get(ids[17]).sent, 1);
  assert.equal(stats.get(A).sent, 4);
});

test("D5: source guard: the campaigns page no longer downloads every sent row", () => {
  const page = readFileSync(new URL("../app/admin/email/campaigns/page.tsx", import.meta.url), "utf8");
  assert.ok(!page.includes("supabaseRestAll"));
  assert.ok(page.includes("loadCampaignListStats"));
});