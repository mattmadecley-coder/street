// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as db from "./fakes/supabase-rest.ts";
import { recoverQueuedClassifications } from "../lib/classification-recovery.ts";
import {
  DEFAULT_RUN_BUDGET,
  DEFAULT_RUN_IDLE_SECONDS,
  MIN_RUN_IDLE_SECONDS,
  releaseClassificationBudget,
  reserveClassificationBudget,
  runBudget,
  runIdleSeconds,
} from "../lib/classification-budget.ts";

// ---- A JavaScript port of supabase/migrations/20261209_classification_run_budget.sql ----------------
// The real SQL is exercised by tests/classification-budget-sql.test.ts (needs PGLITE_PATH) and was run
// against a real Postgres for the concurrency check. This port lets the worker tests run everywhere.
let clock = 0;
let state;
let batches;
function resetBudgetDb() {
  clock = 1_000_000;
  state = { runId: 1, lastGrantAt: null, used: 0 };
  batches = new Map();
  db.__rpc("reserve_classification_budget", (body) => {
    const want = Math.max(Number(body.p_want) || 0, 0);
    const budget = Math.max(Number(body.p_budget) || 0, 0);
    const idle = Math.max(Number(body.p_idle_seconds ?? 3600), 60);
    const prior = batches.get(body.p_batch);
    if (prior) return { granted: prior.granted - prior.refunded, used: state.used, budget, run_id: state.runId, exhausted: state.used >= budget, replayed: true };
    if (state.lastGrantAt === null || state.lastGrantAt < clock - idle * 1000) state = { runId: state.runId + 1, lastGrantAt: null, used: 0 };
    const granted = Math.min(want, Math.max(budget - state.used, 0));
    if (granted > 0) {
      state.used += granted;
      state.lastGrantAt = clock;
      batches.set(body.p_batch, { runId: state.runId, granted, refunded: 0 });
    }
    return { granted, used: state.used, budget, run_id: state.runId, exhausted: state.used >= budget, replayed: false };
  });
  db.__rpc("release_classification_budget", (body) => {
    const batch = batches.get(body.p_batch);
    if (!batch) return 0;
    const target = Math.min(Math.max(Number(body.p_unused) || 0, 0), batch.granted);
    const delta = target - batch.refunded;
    if (delta <= 0) return 0;
    batch.refunded = target;
    if (batch.runId === state.runId) state.used = Math.max(state.used - delta, 0);
    return delta;
  });
}

// ---- OpenRouter mock ------------------------------------------------------------------------------
const realFetch = globalThis.fetch;
let aiCalls = 0;
function mockAi(handler) {
  process.env.OPENROUTER_API_KEY = "test-key";
  globalThis.fetch = async (_url, init) => {
    aiCalls += 1;
    const out = handler(JSON.parse(init.body));
    return { ok: out.status === 200, status: out.status, json: async () => out.body };
  };
}
const confident = () => ({
  status: 200,
  body: { model: "test/model", choices: [{ message: { content: JSON.stringify({ group: "Apparel", category: "Tops", type: "Knitwear", detail: "Sweaters", activity: "none", tags: [], colors: ["Gray"], confidence: "high" }) } }] },
});
const outage = () => ({ status: 402, body: { error: { message: "Insufficient credits" } } });

function pending(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(3, "0")}`,
    title: `Product ${i}`,
    description: "",
    category: "Apparel",
    tags: [],
    colors: [],
    classification_status: "pending",
    is_active: true,
    created_at: `2026-12-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
  }));
}
const statuses = () => db.__rows("products").reduce((acc, row) => ({ ...acc, [row.classification_status]: (acc[row.classification_status] ?? 0) + 1 }), {});

beforeEach(() => {
  db.__reset();
  resetBudgetDb();
  aiCalls = 0;
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "12";
  delete process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.STREET_CLASSIFIER_RUN_BUDGET;
  delete process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS;
});

test("chained batches stop at the run budget: 20 pending products, budget 12, exactly 12 AI calls", async () => {
  db.__table("products", pending(20));
  mockAi(confident);

  const one = await recoverQueuedClassifications(8);
  assert.equal(one.results.length, 8);
  assert.equal(one.budgetExhausted, false, "4 units are still left, so the chain may continue");
  assert.equal(one.found >= one.limit, true, "a full batch is what makes the route chain another one");

  const two = await recoverQueuedClassifications(8);
  assert.equal(two.found, 8);
  assert.equal(two.results.length, 4, "only the 4 remaining units are granted");
  assert.equal(two.budgetHeldBack, 4);
  assert.equal(two.budgetExhausted, true, "the route must not chain another batch");

  const three = await recoverQueuedClassifications(8);
  assert.equal(three.results.length, 0);
  assert.equal(three.budgetExhausted, true);
  assert.equal(aiCalls, 12, "the AI was called for exactly the budget, never more");
  assert.deepEqual(statuses(), { classified: 12, pending: 8 }, "held-back products stay pending for the next run");
});

test("a budget of 0 pauses classification: no AI calls and everything stays pending", async () => {
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "0";
  db.__table("products", pending(8));
  mockAi(confident);
  const run = await recoverQueuedClassifications(8);
  assert.equal(aiCalls, 0);
  assert.equal(run.results.length, 0);
  assert.equal(run.budgetExhausted, true);
  assert.deepEqual(statuses(), { pending: 8 });
});

test("an AI outage costs nothing: the reserved units are refunded so the run can retry", async () => {
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "8";
  db.__table("products", pending(8));
  mockAi(outage);
  const run = await recoverQueuedClassifications(8);
  assert.equal(run.outage, true);
  assert.equal(run.deferred, 8);
  assert.equal(state.used, 0, "units for requests the AI refused are given back");
  mockAi(confident);
  const retry = await recoverQueuedClassifications(8);
  assert.equal(retry.results.length, 8, "the whole budget is still available after the outage");
});

test("the guard fails closed: if the budget cannot be read, nothing is sent to the AI", async () => {
  db.__table("products", pending(8));
  db.__rpc("reserve_classification_budget", () => { throw new Error("function public.reserve_classification_budget does not exist"); });
  mockAi(confident);
  const run = await recoverQueuedClassifications(8);
  assert.equal(aiCalls, 0);
  assert.equal(run.budgetUnavailable, true);
  assert.equal(run.budgetExhausted, true);
  assert.deepEqual(statuses(), { pending: 8 });
});

test("retry safety: the same batch id is charged once, and a refund applied twice is refunded once", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const first = await reserveClassificationBudget(id, 5);
  assert.equal(first.granted, 5);
  assert.equal(first.replayed, false);
  const again = await reserveClassificationBudget(id, 5);
  assert.equal(again.replayed, true);
  assert.equal(again.granted, 5);
  assert.equal(state.used, 5, "the retry charged nothing more");

  await releaseClassificationBudget(id, 3);
  await releaseClassificationBudget(id, 3);
  assert.equal(state.used, 2, "refunded once even though it was applied twice");
  await releaseClassificationBudget(id, 50);
  assert.equal(state.used, 0, "a refund can never exceed what was granted");
  await releaseClassificationBudget(id, 50);
  assert.equal(state.used, 0);
});

test("concurrent workers can never be granted more than the budget in total", async () => {
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "8";
  db.__table("products", pending(8));
  mockAi(confident);
  const [a, b] = await Promise.all([recoverQueuedClassifications(8), recoverQueuedClassifications(8)]);
  assert.equal(a.results.length + b.results.length, 8);
  assert.equal(aiCalls, 8, "two workers that both saw the same 8 products spent the budget once, not twice");

  const grants = await Promise.all(Array.from({ length: 6 }, (_, i) => reserveClassificationBudget(`00000000-0000-4000-8000-00000000000${i}`, 5)));
  assert.equal(grants.reduce((sum, grant) => sum + grant.granted, 0), 0, "the run is already exhausted");
});

test("reset and expiry: a run ends only after the idle window with nothing granted", async () => {
  process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS = "600";
  const grant = (n) => reserveClassificationBudget(`22222222-2222-4222-8222-${String(n).padStart(12, "0")}`, 12);
  const a = await grant(1);
  assert.equal(a.granted, 12);
  assert.equal(a.exhausted, true);

  clock += 5 * 60_000;
  assert.equal((await grant(2)).granted, 0, "5 minutes later the run is still the same run");
  clock += 4 * 60_000;
  assert.equal((await grant(3)).granted, 0, "attempts while exhausted do not keep the run alive");
  clock += 2 * 60_000; // 11 minutes after the last grant, longer than the 10 minute window
  const fresh = await grant(4);
  assert.equal(fresh.granted, 12, "after the idle window a new run starts with a fresh budget");
  assert.equal(fresh.runId, a.runId + 1);
});

test("a refund for a batch from an earlier run does not touch the new run's budget", async () => {
  process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS = "60";
  const old = "33333333-3333-4333-8333-333333333333";
  await reserveClassificationBudget(old, 12);
  clock += 120_000;
  const fresh = await reserveClassificationBudget("44444444-4444-4444-8444-444444444444", 5);
  assert.equal(fresh.used, 5);
  await releaseClassificationBudget(old, 12);
  assert.equal(state.used, 5, "the old run's refund is not credited to the new run");
});

test("settings: defaults, invalid values, zero, and the idle minimum", () => {
  delete process.env.STREET_CLASSIFIER_RUN_BUDGET;
  assert.equal(runBudget(), DEFAULT_RUN_BUDGET);
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "0";
  assert.equal(runBudget(), 0);
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "-5";
  assert.equal(runBudget(), DEFAULT_RUN_BUDGET);
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "abc";
  assert.equal(runBudget(), DEFAULT_RUN_BUDGET);
  process.env.STREET_CLASSIFIER_RUN_BUDGET = "250";
  assert.equal(runBudget(), 250);
  assert.equal(runIdleSeconds(), DEFAULT_RUN_IDLE_SECONDS);
  process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS = "5";
  assert.equal(runIdleSeconds(), DEFAULT_RUN_IDLE_SECONDS, "below the minimum is ignored");
  process.env.STREET_CLASSIFIER_RUN_IDLE_SECONDS = String(MIN_RUN_IDLE_SECONDS);
  assert.equal(runIdleSeconds(), MIN_RUN_IDLE_SECONDS);
});

test("every place that chains another classifier batch checks the budget", () => {
  const classify = readFileSync(new URL("../app/api/cron/classify/route.ts", import.meta.url), "utf8");
  const catalog = readFileSync(new URL("../app/api/cron/catalog/route.ts", import.meta.url), "utf8");
  assert.match(classify, /shouldContinue = run\.found >= run\.limit && !run\.outage && !run\.budgetExhausted/);
  assert.match(catalog, /!run\.budgetExhausted && run\.found >= run\.limit\) await triggerClassificationDrain/);
  const recovery = readFileSync(new URL("../lib/classification-recovery.ts", import.meta.url), "utf8");
  assert.ok(recovery.indexOf("reserveClassificationBudget(batchId") < recovery.indexOf("mapConcurrent(allowed"), "the budget is reserved before any product goes to the AI");
});
