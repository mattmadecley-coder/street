// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

// Audit B1: only the first page of a paged read asks PostgREST for the exact count.
// This imports the REAL lib/supabase-rest.ts (not the fake) with fetch stubbed.
const realFetch = globalThis.fetch;
const seen: Array<{ range: string; prefer: string }> = [];
const TOTAL = 2300;

beforeEach(() => {
  seen.length = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  globalThis.fetch = (async (_url: string, init: any) => {
    const range = String(init.headers.Range);
    const [from, to] = range.split("-").map(Number);
    const end = Math.min(to, TOTAL - 1);
    const rows = Array.from({ length: Math.max(0, end - from + 1) }, (_, i) => ({ id: from + i }));
    const prefer = String(init.headers.Prefer);
    seen.push({ range, prefer });
    const counted = prefer.includes("count=exact");
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `${from}-${end}/${counted ? TOTAL : "*"}` } });
  }) as any;
});
afterEach(() => { globalThis.fetch = realFetch; });

test("supabaseRestAll counts once (first page) and returns exactly the same rows", async () => {
  const { supabaseRestAll } = await import("../lib/supabase-rest.ts");
  const rows = await supabaseRestAll("t?select=id", 500);
  assert.equal(rows.length, TOTAL);
  assert.deepEqual(rows.map((r) => r.id), Array.from({ length: TOTAL }, (_, i) => i), "no gaps, no overlap, in order");
  assert.equal(seen.length, 5);
  assert.equal(seen.filter((s) => s.prefer.includes("count=exact")).length, 1);
  assert.ok(seen.find((s) => s.range === "0-499").prefer.includes("count=exact"));
});

test("supabaseRestPage still returns the exact total by default (callers that need it are unchanged)", async () => {
  const { supabaseRestPage } = await import("../lib/supabase-rest.ts");
  const page = await supabaseRestPage("t?select=id", { from: 0, to: 0 });
  assert.equal(page.total, TOTAL);
  assert.ok(seen[0].prefer.includes("count=exact"));
  const uncounted = await supabaseRestPage("t?select=id", { from: 0, to: 9 }, { count: false });
  assert.equal(uncounted.total, 0);
  assert.equal(uncounted.data.length, 10);
  assert.ok(!seen[1].prefer.includes("count=exact"));
});

test("maxItems still caps the result", async () => {
  const { supabaseRestAll } = await import("../lib/supabase-rest.ts");
  const rows = await supabaseRestAll("t?select=id", 500, 1200);
  assert.equal(rows.length, 1200);
});
