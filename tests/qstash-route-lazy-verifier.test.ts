// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";

// Regression: the route used to create the QStash verifier when the module loaded,
// so `next build` crashed anywhere the signing keys were missing (CI, fresh checkout).
test("sync-brand route module loads without QStash signing keys", async () => {
  const saved = {
    cur: process.env.QSTASH_CURRENT_SIGNING_KEY,
    next: process.env.QSTASH_NEXT_SIGNING_KEY,
  };
  delete process.env.QSTASH_CURRENT_SIGNING_KEY;
  delete process.env.QSTASH_NEXT_SIGNING_KEY;
  try {
    const mod = await import("../app/api/qstash/sync-brand/route.ts");
    assert.equal(typeof mod.POST, "function");
  } finally {
    if (saved.cur !== undefined) process.env.QSTASH_CURRENT_SIGNING_KEY = saved.cur;
    if (saved.next !== undefined) process.env.QSTASH_NEXT_SIGNING_KEY = saved.next;
  }
});

test("sync-brand route still refuses an unsigned request when keys are set", async () => {
  process.env.QSTASH_CURRENT_SIGNING_KEY = "test-current-key";
  process.env.QSTASH_NEXT_SIGNING_KEY = "test-next-key";
  const { POST } = await import("../app/api/qstash/sync-brand/route.ts");
  const res = await POST(
    new Request("http://localhost/api/qstash/sync-brand", {
      method: "POST",
      body: JSON.stringify({ slug: "x" }),
    })
  );
  assert.ok(res.status === 401 || res.status === 403, "unsigned request must be rejected, got " + res.status);
});
