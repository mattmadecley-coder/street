// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { __reset, __table, __rows } from "./fakes/supabase-rest.ts";

delete process.env.RESEND_API_KEY; // no notification email in tests

const { POST } = await import("../app/api/brand-applications/route.ts");

const application = {
  brandName: "Test Brand",
  applicantName: "Test Person",
  role: "Founder",
  website: "https://example.com",
  instagram: "@testbrand",
  fulfillment: "pre-made",
  directCheckout: "yes",
  phone: "555-0100",
  email: "test@example.com",
  notes: "",
};

beforeEach(() => {
  __reset();
  __table("brand_applications");
});

function post(body, ip) {
  return POST(
    new Request("http://localhost/api/brand-applications", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    })
  );
}

test("a normal application is saved once", async () => {
  const res = await post(application, "203.0.113.1");
  assert.equal(res.status, 201);
  assert.equal(__rows("brand_applications").length, 1);
  assert.equal(__rows("brand_applications")[0].brand_name, "Test Brand");
});

test("a filled honeypot gets a fake success and stores nothing", async () => {
  const res = await post({ ...application, internalRef: "x-0199" }, "203.0.113.2");
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(__rows("brand_applications").length, 0);
});

test("the sixth try from one address in ten minutes gets 429 and writes nothing", async () => {
  for (let i = 0; i < 5; i++) {
    const res = await post({ ...application, email: `t${i}@example.com` }, "203.0.113.3");
    assert.equal(res.status, 201, "try " + (i + 1));
  }
  assert.equal(__rows("brand_applications").length, 5);
  const blocked = await post(application, "203.0.113.3");
  assert.equal(blocked.status, 429);
  assert.equal(__rows("brand_applications").length, 5, "a blocked request must not write");
  // another address is unaffected
  const other = await post(application, "203.0.113.4");
  assert.equal(other.status, 201);
});

test("honeypot posts count toward the limit too", async () => {
  for (let i = 0; i < 5; i++) await post({ ...application, internalRef: "x" }, "203.0.113.5");
  const blocked = await post({ ...application, internalRef: "x" }, "203.0.113.5");
  assert.equal(blocked.status, 429);
});

test("missing required fields are still rejected with 400", async () => {
  const res = await post({ ...application, email: "" }, "203.0.113.6");
  assert.equal(res.status, 400);
  assert.equal(__rows("brand_applications").length, 0);
});
