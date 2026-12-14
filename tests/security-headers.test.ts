// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import nextConfig from "../next.config.ts";
import { CHECKOUT_ENFORCED_HEADERS, CHECKOUT_SUCCESS_ENFORCED_HEADERS, CHECKOUT_SUCCESS_SECURITY_POLICY, SECURITY_HEADERS, CONTENT_SECURITY_POLICY_REPORT_ONLY, PERMISSIONS_POLICY } from "../lib/security-headers.ts";
import { isStagingSite } from "../lib/site-env.ts";

const header = (name) => SECURITY_HEADERS.find((entry) => entry.key.toLowerCase() === name.toLowerCase())?.value;

test("every required security header is present exactly once", () => {
  for (const name of [
    "Strict-Transport-Security",
    "X-Content-Type-Options",
    "X-Frame-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "Content-Security-Policy-Report-Only",
  ]) {
    assert.equal(SECURITY_HEADERS.filter((entry) => entry.key === name).length, 1, name);
  }
});

test("header values are the intended ones", () => {
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  assert.equal(header("X-Frame-Options"), "SAMEORIGIN");
  assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(header("Strict-Transport-Security"), "max-age=31536000; includeSubDomains");
  assert.doesNotMatch(header("Strict-Transport-Security"), /preload/);
});

test("site-wide the CSP is report-only; only the checkout pages enforce it", () => {
  assert.equal(header("Content-Security-Policy"), undefined);
  assert.ok(header("Content-Security-Policy-Report-Only"));
  assert.deepEqual(CHECKOUT_ENFORCED_HEADERS, [{ key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY_REPORT_ONLY }]);
});

test("the enforced checkout policy allows Stripe, Google Pay and Google Analytics but no other script origin", () => {
  const directives = Object.fromEntries(CONTENT_SECURITY_POLICY_REPORT_ONLY.split("; ").map((d) => [d.split(" ")[0], d]));
  const scriptOrigins = directives["script-src"].split(" ").filter((part) => part.startsWith("https://"));
  assert.deepEqual(scriptOrigins.sort(), [
    "https://*.js.stripe.com", "https://js.stripe.com", "https://maps.googleapis.com", "https://static.cloudflareinsights.com", "https://www.googletagmanager.com",
  ].sort());
  assert.match(directives["frame-src"], /https:\/\/pay\.google\.com/);
  assert.match(directives["connect-src"], /https:\/\/www\.google-analytics\.com/);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY_REPORT_ONLY, /\*(?!\.)/, "no bare wildcard source");
});

test("only the post-payment success policy allows ad-pixel origins", () => {
  assert.doesNotMatch(CONTENT_SECURITY_POLICY_REPORT_ONLY, /connect\.facebook\.net|analytics\.tiktok\.com/);
  assert.match(CHECKOUT_SUCCESS_SECURITY_POLICY, /connect\.facebook\.net/);
  assert.match(CHECKOUT_SUCCESS_SECURITY_POLICY, /analytics\.tiktok\.com/);
  assert.deepEqual(CHECKOUT_SUCCESS_ENFORCED_HEADERS, [{ key: "Content-Security-Policy", value: CHECKOUT_SUCCESS_SECURITY_POLICY }]);
});

test("the CSP locks down plugins, base tag, form targets and framing", () => {
  for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'", "default-src 'self'"]) {
    assert.ok(CONTENT_SECURITY_POLICY_REPORT_ONLY.split("; ").includes(directive), directive);
  }
});

test("the CSP keeps what the site really needs: any https image, Cloudflare analytics, inline hydration", () => {
  const directives = Object.fromEntries(CONTENT_SECURITY_POLICY_REPORT_ONLY.split("; ").map((d) => [d.split(" ")[0], d]));
  assert.match(directives["img-src"], /https:/);
  assert.match(directives["script-src"], /static\.cloudflareinsights\.com/);
  assert.match(directives["script-src"], /'unsafe-inline'/);
  assert.match(directives["connect-src"], /cloudflareinsights\.com/);
  assert.match(directives["frame-src"], /about:/, "admin email previews use srcdoc iframes");
});

test("the permissions policy never blocks share or clipboard, which product pages and Fit Wars use", () => {
  assert.doesNotMatch(PERMISSIONS_POLICY, /clipboard|web-share|share/);
  assert.match(PERMISSIONS_POLICY, /camera=\(\)/);
  assert.match(PERMISSIONS_POLICY, /microphone=\(\)/);
  assert.match(PERMISSIONS_POLICY, /geolocation=\(\)/);
});

test("the permissions policy lets the site and Stripe show Apple Pay and Google Pay", () => {
  assert.doesNotMatch(PERMISSIONS_POLICY, /payment=\(\)/);
  assert.match(PERMISSIONS_POLICY, /payment=\(self "https:\/\/js\.stripe\.com"/);
});

test("the CSP lets Stripe's card form load", () => {
  const directives = Object.fromEntries(CONTENT_SECURITY_POLICY_REPORT_ONLY.split("; ").map((d) => [d.split(" ")[0], d]));
  assert.match(directives["script-src"], /https:\/\/js\.stripe\.com/);
  assert.match(directives["frame-src"], /https:\/\/js\.stripe\.com/);
  assert.match(directives["connect-src"], /https:\/\/api\.stripe\.com/);
});

test("only the staging site is told to stay out of search", () => {
  assert.equal(isStagingSite("https://staging.streetdotcom.com"), true);
  assert.equal(isStagingSite("https://www.staging.streetdotcom.com"), true);
  assert.equal(isStagingSite("http://localhost:3000"), true);
  assert.equal(isStagingSite("https://streetdotcom.com"), false);
  assert.equal(isStagingSite(undefined), false);
  assert.equal(isStagingSite("https://streetdotcom.com", "staging"), true, "STREET_ENV can force staging");
  assert.equal(isStagingSite("https://staging.streetdotcom.com", "production"), false, "STREET_ENV can force production");
  assert.equal(header("X-Robots-Tag"), undefined, "tests run as production");
});

test("next.config hides X-Powered-By and applies the headers to every path", async () => {
  assert.equal(nextConfig.poweredByHeader, false);
  const rules = await nextConfig.headers();
  assert.equal(rules.length, 3);
  assert.equal(rules[0].source, "/:path*");
  assert.deepEqual(rules[0].headers, SECURITY_HEADERS);
  assert.equal(rules[1].source, "/checkout/:path*");
  assert.deepEqual(rules[1].headers, CHECKOUT_ENFORCED_HEADERS);
  assert.equal(rules[2].source, "/checkout/success");
  assert.deepEqual(rules[2].headers, CHECKOUT_SUCCESS_ENFORCED_HEADERS);
});

test("the existing redirects are untouched", async () => {
  const redirects = await nextConfig.redirects();
  assert.ok(redirects.some((r) => r.source === "/brands/clutch-supply"));
  assert.ok(redirects.some((r) => r.source === "/:path*" && r.has?.[0]?.value === "www.streetdotcom.com"));
});
