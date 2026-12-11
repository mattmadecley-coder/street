// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { collectKeyset, isStatementTimeout, keysetFilter, retryOnStatementTimeout } from "../lib/supabase-keyset";

/** The database side of keyset paging: rows strictly after the cursor in (created_at desc, id desc) order. */
function fakeDb(rows, pageSize) {
  const ordered = [...rows].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));
  let calls = 0;
  const fetchPage = async (cursor) => {
    calls += 1;
    const after = cursor ? ordered.filter((r) => r.created_at < cursor.created_at || (r.created_at === cursor.created_at && r.id < cursor.id)) : ordered;
    return after.slice(0, pageSize);
  };
  return { fetchPage, calls: () => calls, ordered };
}

function makeRows(n, tieEvery = 0) {
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    created_at: new Date(Date.UTC(2026, 11, 1) + (tieEvery ? Math.floor(i / tieEvery) : i) * 1000).toISOString(),
  }));
}

test("keysetFilter: no cursor is empty; a cursor gives a strict (created_at, id) comparison with encoded values", () => {
  assert.equal(keysetFilter(null), "");
  const filter = keysetFilter({ created_at: "2026-12-08T17:34:22.123456+00:00", id: "abc-1" });
  assert.equal(filter, "&created_at=lte.2026-12-08T17%3A34%3A22.123456%2B00%3A00&or=(created_at.lt.2026-12-08T17%3A34%3A22.123456%2B00%3A00,and(created_at.eq.2026-12-08T17%3A34%3A22.123456%2B00%3A00,id.lt.abc-1))");
});

test("collectKeyset returns every row once, newest first, across page boundaries", async () => {
  const db = fakeDb(makeRows(2500), 1000);
  const rows = await collectKeyset(db.fetchPage, 1000);
  assert.equal(rows.length, 2500);
  assert.equal(new Set(rows.map((r) => r.id)).size, 2500);
  assert.deepEqual(rows.map((r) => r.id), db.ordered.map((r) => r.id));
  assert.equal(db.calls(), 3);
});

test("rows that share a created_at across a page boundary are neither lost nor repeated", async () => {
  // 7 rows per timestamp and 10 per page: every boundary splits a tie group.
  const db = fakeDb(makeRows(100, 7), 10);
  const rows = await collectKeyset(db.fetchPage, 10);
  assert.equal(rows.length, 100);
  assert.equal(new Set(rows.map((r) => r.id)).size, 100);
});

test("maxItems stops early with exactly that many rows, and a full last page costs one extra empty read", async () => {
  const db = fakeDb(makeRows(5000), 1000);
  assert.equal((await collectKeyset(db.fetchPage, 1000, 2300)).length, 2300);
  assert.equal(db.calls(), 3);
  const exact = fakeDb(makeRows(2000), 1000);
  assert.equal((await collectKeyset(exact.fetchPage, 1000)).length, 2000);
  assert.equal(exact.calls(), 3);
});

test("an empty table returns no rows after one read", async () => {
  const db = fakeDb([], 1000);
  assert.deepEqual(await collectKeyset(db.fetchPage, 1000), []);
  assert.equal(db.calls(), 1);
});

test("the analytics loaders use keyset paging and no longer page analytics tables by offset", () => {
  const source = readFileSync(new URL("../lib/analytics.ts", import.meta.url), "utf8");
  assert.equal((source.match(/supabaseRestKeyset</g) ?? []).length, 3, "recentRows, readSiteEvents, readOutboundClicks");
  assert.equal(/site_events\?select[^`]*order=created_at\.desc/.test(source), false);
  assert.equal(/outbound_clicks\?select[^`]*order=created_at\.desc/.test(source), false);
});

test("retryOnStatementTimeout retries a timed-out page and returns the later success", async () => {
  let calls = 0;
  const result = await retryOnStatementTimeout(async () => {
    calls += 1;
    if (calls < 3) throw new Error("canceling statement due to statement timeout");
    return "ok";
  }, 3, 1);
  assert.equal(result, "ok");
  assert.equal(calls, 3);
});

test("retryOnStatementTimeout gives up after the last attempt and never retries other errors", async () => {
  let timeouts = 0;
  await assert.rejects(retryOnStatementTimeout(async () => { timeouts += 1; throw new Error("canceling statement due to statement timeout"); }, 3, 1), /statement timeout/);
  assert.equal(timeouts, 3);
  let others = 0;
  await assert.rejects(retryOnStatementTimeout(async () => { others += 1; throw new Error("permission denied"); }, 3, 1), /permission denied/);
  assert.equal(others, 1);
  assert.equal(isStatementTimeout(new Error("code 57014")), true);
  assert.equal(isStatementTimeout(new Error("fetch failed")), false);
});
