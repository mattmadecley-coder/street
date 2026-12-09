// @ts-nocheck -- run with `npm test` (Node's built-in runner).
// Runs the real migration SQL for the classifier run budget in Postgres (PGlite).
// Needs @electric-sql/pglite; set PGLITE_PATH to a folder that has it installed, otherwise the tests are skipped.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const pglitePath = process.env.PGLITE_PATH;
const migration = readFileSync(new URL("../supabase/migrations/20261209_classification_run_budget.sql", import.meta.url), "utf8");

async function freshDb() {
  const { PGlite } = await import(pathToFileURL(join(pglitePath, "node_modules/@electric-sql/pglite/dist/index.js")).href);
  const pg = new PGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role;");
  await pg.exec(migration);
  return pg;
}
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reserve = async (pg, n, want, budget = 12, idle = 3600) =>
  (await pg.query("select public.reserve_classification_budget($1::uuid, $2, $3, $4) as r", [uuid(n), want, budget, idle])).rows[0].r;
const release = async (pg, n, unused) =>
  (await pg.query("select public.release_classification_budget($1::uuid, $2) as r", [uuid(n), unused])).rows[0].r;
const used = async (pg) => (await pg.query("select units_used, run_id from public.classification_run_budget where id = 1")).rows[0];
const ageLastGrant = (pg, seconds) =>
  pg.query("update public.classification_run_budget set last_grant_at = now() - make_interval(secs => $1::int) where id = 1", [seconds]);

test("SQL: chained reservations stop at the budget", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  assert.equal((await reserve(pg, 1, 8)).granted, 8);
  const second = await reserve(pg, 2, 8);
  assert.equal(second.granted, 4);
  assert.equal(second.exhausted, true);
  assert.equal((await reserve(pg, 3, 8)).granted, 0);
  assert.equal((await used(pg)).units_used, 12);
});

test("SQL: a budget of 0 grants nothing", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  const r = await reserve(pg, 1, 8, 0);
  assert.equal(r.granted, 0);
  assert.equal(r.exhausted, true);
});

test("SQL: a retried reservation is charged once and replays the same grant", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  assert.equal((await reserve(pg, 1, 5)).granted, 5);
  const again = await reserve(pg, 1, 5);
  assert.equal(again.replayed, true);
  assert.equal(again.granted, 5);
  assert.equal((await used(pg)).units_used, 5);
});

test("SQL: refunds are absolute per batch, capped at the grant, and applied once", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  await reserve(pg, 1, 8);
  assert.equal(await release(pg, 1, 3), 3);
  assert.equal(await release(pg, 1, 3), 0, "same refund again changes nothing");
  assert.equal((await used(pg)).units_used, 5);
  assert.equal(await release(pg, 1, 100), 5, "capped at what was granted");
  assert.equal((await used(pg)).units_used, 0);
  assert.equal(await release(pg, 999, 5), 0, "unknown batch is a no-op");
  const replay = await reserve(pg, 1, 8);
  assert.equal(replay.granted, 0, "a fully refunded batch replays as nothing granted");
});

test("SQL: the run resets only after the idle window since the last grant", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  const a = await reserve(pg, 1, 12);
  assert.equal(a.granted, 12);
  await ageLastGrant(pg, 1800);
  assert.equal((await reserve(pg, 2, 5, 12, 3600)).granted, 0, "30 minutes in, still the same run");
  assert.equal((await pg.query("select last_grant_at is not null as ok from public.classification_run_budget")).rows[0].ok, true);
  await ageLastGrant(pg, 3700);
  const fresh = await reserve(pg, 3, 12, 12, 3600);
  assert.equal(fresh.granted, 12);
  assert.equal(Number(fresh.run_id), Number(a.run_id) + 1);
});

test("SQL: a refund from an earlier run does not touch the new run", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  await reserve(pg, 1, 12);
  await ageLastGrant(pg, 4000);
  await reserve(pg, 2, 5);
  assert.equal((await used(pg)).units_used, 5);
  assert.equal(await release(pg, 1, 12), 12, "recorded against the old batch");
  assert.equal((await used(pg)).units_used, 5, "but not credited to the new run");
});

test("SQL: concurrent reservations never grant more than the budget in total", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => reserve(pg, i + 1, 5, 12)));
  assert.equal(results.reduce((sum, r) => sum + r.granted, 0), 12);
  assert.equal((await used(pg)).units_used, 12);
});

test("SQL: the idle window has a 60 second minimum, and clients cannot call the functions", { skip: !pglitePath }, async () => {
  const pg = await freshDb();
  await reserve(pg, 1, 12, 12, 1);
  await ageLastGrant(pg, 30);
  assert.equal((await reserve(pg, 2, 5, 12, 1)).granted, 0, "30 seconds is inside the 60 second minimum");
  const grants = (await pg.query("select grantee from information_schema.routine_privileges where routine_name = 'reserve_classification_budget' order by grantee")).rows.map((r) => r.grantee);
  assert.ok(grants.includes("service_role"));
  assert.ok(!grants.includes("anon") && !grants.includes("authenticated"));
});
