// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { clientIpFromHeaders } from "../lib/client-ip.ts";
import { clientIp } from "../lib/email-marketing.ts";
import { __reset, __table, __rows } from "./fakes/supabase-rest.ts";

delete process.env.RESEND_API_KEY;
const { POST } = await import("../app/api/brand-applications/route.ts");

const h = (obj) => new Headers(obj);

test("the Cloudflare header wins, even when x-forwarded-for says something else", () => {
  assert.equal(clientIpFromHeaders(h({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.2.3.4, 172.71.0.9" })), "198.51.100.7");
});

test("without the Cloudflare header, the right-most forwarded entry is used, not the client-supplied left-most one", () => {
  assert.equal(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6, 172.71.0.9" })), "172.71.0.9");
  assert.equal(clientIpFromHeaders(h({ "x-forwarded-for": "203.0.113.9" })), "203.0.113.9");
});

test("fallbacks: x-real-ip, then unknown; whitespace and empty entries are ignored", () => {
  assert.equal(clientIpFromHeaders(h({ "x-real-ip": " 192.0.2.5 " })), "192.0.2.5");
  assert.equal(clientIpFromHeaders(h({})), "unknown");
  assert.equal(clientIpFromHeaders(h({ "cf-connecting-ip": "  " })), "unknown");
  assert.equal(clientIpFromHeaders(h({ "x-forwarded-for": " , " })), "unknown");
});

test("email-marketing clientIp uses the same rules", () => {
  const req = new Request("https://streetdotcom.com/x", { headers: { "cf-connecting-ip": "198.51.100.8", "x-forwarded-for": "9.9.9.9" } });
  assert.equal(clientIp(req), "198.51.100.8");
});

beforeEach(() => {
  __reset();
  __table("brand_applications");
});

const application = { brandName: "T", applicantName: "T", role: "F", website: "https://example.com", instagram: "@t", fulfillment: "pre-made", directCheckout: "yes", phone: "1", email: "t@example.com", notes: "" };
const post = (headers) =>
  POST(new Request("http://localhost/api/brand-applications", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(application) }));

test("a visitor cannot dodge a limit by changing x-forwarded-for when the Cloudflare header is the same", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post({ "cf-connecting-ip": "198.51.100.20", "x-forwarded-for": `10.1.1.${i}` })).status, 201);
  assert.equal((await post({ "cf-connecting-ip": "198.51.100.20", "x-forwarded-for": "10.1.1.99" })).status, 429);
  assert.equal(__rows("brand_applications").length, 5);
});

test("two different visitors behind the same Cloudflare edge do not share a limit", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post({ "cf-connecting-ip": "198.51.100.30", "x-forwarded-for": "172.71.0.9" })).status, 201);
  assert.equal((await post({ "cf-connecting-ip": "198.51.100.31", "x-forwarded-for": "172.71.0.9" })).status, 201);
});
