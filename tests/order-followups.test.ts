// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { reminderDue, checkInDue, runOrderFollowups, followupEnabled } from "../lib/order-followups.ts";
import { __reset, __table, __rows } from "./fakes/supabase-rest.ts";

const now = Date.parse("2026-12-12T12:00:00Z");
const ago = h => new Date(now - h * 3600000).toISOString();
const id = "cccccccc-aaaa-4444-bbbb-cccccccccccc";
const order = { id, email: "a@example.com", placed_at: ago(2), is_test: false, stripe_livemode: true, status: "pending", order_number: "ST-1" };

test("follow-ups default off and skip test, recent and expired orders", () => {
  assert.equal(followupEnabled("CHECKOUT_REMINDER_EMAILS", {}), false);
  assert.ok(reminderDue(order, now));
  for (const patch of [{is_test:true}, {status:"paid"}, {placed_at:ago(21)}, {placed_at:ago(0.5)}]) assert.equal(reminderDue({...order,...patch},now),false);
  const paid = {...order,status:"paid"};
  assert.ok(checkInDue(paid, ago(240), now));
  for (const date of [ago(239),ago(961),null]) assert.equal(checkInDue(paid,date,now),false);
});

test("only eligible rows send, with unsubscribe, stable key and truthful delivery history", async t => {
  __reset();
  const env = process.env;
  process.env = {...env, CHECKOUT_REMINDER_EMAILS:"on", ORDER_CHECKIN_EMAILS:"off", RESEND_API_KEY:"fake", BRAND_REPORTS_MAILING_ADDRESS:"123 A & B", NEXT_PUBLIC_SITE_URL:"https://example.com"};
  t.after(() => { process.env = env; });
  __table("commerce_settings");
  __table("order_events");
  __table("orders",[order]);
  __table("order_items",[{order_id:id,title:"Shirt",quantity:1,street_price_cents:5000}]);
  __table("due_order_followups");
  let ok = false;
  const send = t.mock.method(globalThis,"fetch",async () => Response.json(ok ? {id:"msg"} : {message:"failed"}, {status:ok?200:500}));
  await runOrderFollowups({now});
  assert.equal(send.mock.callCount(),0);
  __table("due_order_followups",[{id, mail_kind:"checkout_reminder", token:"abc", email:order.email}]);
  assert.equal((await runOrderFollowups({now})).reminders.sent,0);
  assert.equal(__rows("order_events")[0].kind,"email_not_sent");
  ok = true;
  assert.equal((await runOrderFollowups({now})).reminders.sent,1);
  assert.equal(__rows("order_events")[1].kind,"email_sent");
  const req = send.mock.calls[1].arguments[1];
  assert.equal(req.headers["Idempotency-Key"],send.mock.calls[0].arguments[1].headers["Idempotency-Key"]);
  const msg = JSON.parse(req.body);
  assert.match(msg.html,/123 A &amp; B/);
  assert.match(msg.text,/unsubscribe\?t=abc/);
  assert.equal(msg.headers["List-Unsubscribe-Post"],"List-Unsubscribe=One-Click");
});
