// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { UnsafeUrlError, assertSafeUrl, isPublicAddress, safeFetch } from "../lib/safe-fetch.ts";

const publicDns = async () => ["93.184.216.34"];
const dns = (table: Record<string, string[]>) => async (host: string) => { if (!table[host]) throw new Error("ENOTFOUND"); return table[host]; };

test("addresses: private, loopback, link-local, metadata and reserved ranges are not public", () => {
  for (const bad of ["127.0.0.1", "127.9.9.9", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.1.2.3", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "2001:db8::1", "not-an-ip", ""]) {
    assert.equal(isPublicAddress(bad), false, bad);
  }
  for (const good of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "172.15.255.255", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(good), true, good);
});

test("urls: only public https is accepted", async () => {
  for (const bad of ["http://example.com", "ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "https://localhost/", "https://app.localhost/", "https://printer.local/", "https://db.internal/", "https://intranet/",
    "https://127.0.0.1/", "https://[::1]/", "https://169.254.169.254/latest/meta-data/", "https://2130706433/", "https://0x7f.1/", "https://017700000001/", "https://10.0.0.1:8080/", "https://user:pw@example.com/", "not a url", ""]) {
    await assert.rejects(assertSafeUrl(bad, publicDns), UnsafeUrlError, bad);
  }
  assert.equal((await assertSafeUrl("https://example.com/shop", publicDns)).hostname, "example.com");
});

test("urls: a public-looking name that resolves to a private address is refused (any one bad address is enough)", async () => {
  await assert.rejects(assertSafeUrl("https://evil.example.com", dns({ "evil.example.com": ["127.0.0.1"] })), /private address/);
  await assert.rejects(assertSafeUrl("https://evil.example.com", dns({ "evil.example.com": ["93.184.216.34", "10.0.0.7"] })), /private address/);
  await assert.rejects(assertSafeUrl("https://evil.example.com", dns({ "evil.example.com": ["::1"] })), /private address/);
  await assert.rejects(assertSafeUrl("https://missing.example.com", dns({})), /did not resolve/);
  await assert.rejects(assertSafeUrl("https://empty.example.com", dns({ "empty.example.com": [] })), /did not resolve/);
});

test("safeFetch: a normal https site is fetched and returned unchanged", async () => {
  const seen: string[] = [];
  const response = await safeFetch("https://brand.example.com/", { headers: { "User-Agent": "x" } }, { resolve: publicDns, fetchImpl: async (url, init) => { seen.push(`${url} ${init.redirect}`); return new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } }); } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html>ok</html>");
  assert.deepEqual(seen, ["https://brand.example.com/ manual"]);
});

test("safeFetch: a refused address never reaches the network", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response("x"); };
  for (const bad of ["http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/", "https://10.0.0.1/", "https://localhost/", "http://brand.example.com/"]) {
    await assert.rejects(safeFetch(bad, {}, { resolve: publicDns, fetchImpl }), UnsafeUrlError, bad);
  }
  assert.equal(called, false);
});

test("safeFetch: redirects are followed and each hop is checked", async () => {
  const hops: string[] = [];
  const fetchImpl = async (url: string) => {
    hops.push(url);
    if (url === "https://a.example.com/") return new Response(null, { status: 301, headers: { location: "https://b.example.com/shop" } });
    if (url === "https://b.example.com/shop") return new Response(null, { status: 302, headers: { location: "/final" } });
    return new Response("done", { status: 200 });
  };
  const response = await safeFetch("https://a.example.com/", {}, { resolve: publicDns, fetchImpl });
  assert.equal(await response.text(), "done");
  assert.deepEqual(hops, ["https://a.example.com/", "https://b.example.com/shop", "https://b.example.com/final"]);
});

test("safeFetch: a redirect to a private, metadata, http or internal target is refused", async () => {
  for (const target of ["http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/admin", "https://10.0.0.1/", "https://internal.example.com/", "http://brand.example.com/", "https://localhost:3000/"]) {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return calls === 1 ? new Response(null, { status: 302, headers: { location: target } }) : new Response("secret"); };
    await assert.rejects(safeFetch("https://a.example.com/", {}, { resolve: dns({ "a.example.com": ["93.184.216.34"], "internal.example.com": ["192.168.0.9"], "brand.example.com": ["93.184.216.34"] }), fetchImpl }), UnsafeUrlError, target);
    assert.equal(calls, 1, `${target} must not be fetched`);
  }
});

test("safeFetch: an origin-pinned request rejects a public cross-origin redirect", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: "https://b.example.com/catalog" } });
  };
  await assert.rejects(
    safeFetch("https://a.example.com/", { allowedRedirectOrigin: "https://a.example.com" }, { resolve: publicDns, fetchImpl }),
    /Redirect changed origin/,
  );
  assert.equal(calls, 1);
});

test("safeFetch: an origin-pinned request allows the canonical www form", async () => {
  let calls = 0;
  const fetchImpl = async (url: string) => {
    calls += 1;
    return calls === 1 ? new Response(null, { status: 302, headers: { location: "https://www.a.example.com/catalog" } }) : new Response("ok");
  };
  const response = await safeFetch("https://a.example.com/", { allowedRedirectOrigin: "https://a.example.com" }, { resolve: publicDns, fetchImpl });
  assert.equal(await response.text(), "ok");
});

test("safeFetch: redirect loops stop at the limit", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return new Response(null, { status: 302, headers: { location: "https://a.example.com/" } }); };
  await assert.rejects(safeFetch("https://a.example.com/", { maxRedirects: 3 }, { resolve: publicDns, fetchImpl }), /Too many redirects/);
  assert.equal(calls, 4);
});

test("safeFetch: oversized bodies are refused by declared length and by actual size", async () => {
  await assert.rejects(safeFetch("https://a.example.com/", { maxBytes: 100 }, { resolve: publicDns, fetchImpl: async () => new Response("x", { headers: { "content-length": "5000" } }) }), /too large/);
  await assert.rejects(safeFetch("https://a.example.com/", { maxBytes: 100 }, { resolve: publicDns, fetchImpl: async () => new Response("y".repeat(500)) }), /too large/);
  const ok = await safeFetch("https://a.example.com/", { maxBytes: 100 }, { resolve: publicDns, fetchImpl: async () => new Response("y".repeat(100)) });
  assert.equal((await ok.text()).length, 100);
});

test("safeFetch: error statuses pass through so callers keep their existing handling", async () => {
  const response = await safeFetch("https://a.example.com/", {}, { resolve: publicDns, fetchImpl: async () => new Response("nope", { status: 404 }) });
  assert.equal(response.status, 404);
  assert.equal(response.ok, false);
});

test("safeFetch: response.url is the final address after redirects (storefront health reads it to spot /password)", async () => {
  const fetchImpl = async (url: string) => url === "https://a.example.com" || url === "https://a.example.com/"
    ? new Response(null, { status: 302, headers: { location: "/password" } })
    : new Response("<html>locked</html>", { status: 200, headers: { "content-type": "text/html" } });
  const response = await safeFetch("https://a.example.com", {}, { resolve: publicDns, fetchImpl });
  assert.equal(response.url, "https://a.example.com/password");
  assert.equal(new URL(response.url).pathname, "/password");
  assert.equal(response.headers.get("content-type"), "text/html");
});
