// @ts-nocheck
import {test} from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { countWork } from "../lib/admin-orders-data.ts";
import { socialSyncWarning } from "../lib/social-dashboard.ts";

test("order counts distinguish failed reads, true zero and queues above previous limits", async () => {
  db.__reset();
  db.__table("brand_orders");
  db.__table("orders");
  await assert.rejects(countWork());
  db.__table("order_requests");
  assert.deepEqual(await countWork(),{toBuy:0,requests:0});
  db.__table("orders", [{id:"fixture-live-order",status:"paid",is_test:false,stripe_livemode:true,fulfillment_status:"queued"}]);
  db.__table("brand_orders",Array.from({length:503},(_,id)=>({id,order_id:"fixture-live-order",status:"queued"})));
  db.__table("order_requests",Array.from({length:204},(_,id)=>({id,order_id:"fixture-live-order",status:"requested"})));
  assert.deepEqual(await countWork(),{toBuy:503,requests:204});
});

test("social pages distinguish missing, stale, failed and current syncs", () => {
  assert.match(socialSyncWarning(null),/unavailable/);
  assert.match(socialSyncWarning([]),/No successful/);
  const job={job:"dashboard_sync",expected_every_minutes:60,last_success_at:new Date().toISOString(),last_status:"ok"};
  assert.equal(socialSyncWarning([job]),null);
  assert.match(socialSyncWarning([{...job,last_success_at:"2020-01-01T00:00:00Z"}]),/out of date/);
  assert.match(socialSyncWarning([{...job,last_status:"failed"}]),/out of date/);
});
