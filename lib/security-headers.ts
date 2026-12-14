/**
 * Security response headers for every route (audit item A2).
 *
 * The Content-Security-Policy is REPORT-ONLY on purpose: browsers log what it
 * would have blocked in the console but block nothing, so it cannot break a
 * page. It is deliberately honest about its limit: Next.js hydrates with inline
 * scripts, and a nonce-based policy would force every page to render per
 * request, which would defeat the CDN caching the public pages rely on. So
 * script-src allows 'unsafe-inline' for now. The policy still locks down
 * everything else (plugins, base tag, form targets, framing, connections).
 *
 * Third-party origins, from an inventory of the source and the live site:
 *  - static.cloudflareinsights.com (script) and cloudflareinsights.com
 *    (connect): Cloudflare Web Analytics, injected by Cloudflare at the edge.
 *  - js.stripe.com (script, frame), api.stripe.com and m.stripe.network
 *    (connect), hooks.stripe.com (frame): Stripe card form on /checkout.
 *  - www.googletagmanager.com (script) and the google-analytics.com family
 *    (connect): Google Analytics on the live site.
 *  - Images may come from any https host (brand storefronts, imgproxy), which
 *    matches next.config remotePatterns.
 *
 * Ad pixels (Meta, TikTok) are not listed on purpose. Site-wide this policy only reports, so they still run. On the
 * checkout pages, where it is enforced, they are blocked, so nothing but Stripe, Google and Cloudflare can run next to
 * a card form. The pixels send Add to cart and the like from the pages before checkout.
 *
 * The checkout pages (/checkout and /checkout/success) are the one place where this policy is ENFORCED, not only
 * reported: that is where cards are typed, and blocking scripts from any other origin is what stops card skimming.
 */

import { isStagingSite } from "./site-env";

function csp(adPixels = false) {
  const scripts = "'self' 'unsafe-inline' https://static.cloudflareinsights.com https://js.stripe.com https://*.js.stripe.com https://maps.googleapis.com https://www.googletagmanager.com";
  const connections = "'self' https://cloudflareinsights.com https://api.stripe.com https://m.stripe.network https://q.stripe.com https://r.stripe.com https://merchant-ui-api.stripe.com https://maps.googleapis.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://stats.g.doubleclick.net";
  return [
    "default-src 'self'",
    // 'unsafe-inline' is required by Next.js inline hydration scripts (see above).
    `script-src ${scripts}${adPixels ? " https://connect.facebook.net https://analytics.tiktok.com" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connections}${adPixels ? " https://www.facebook.com https://graph.facebook.com https://analytics.tiktok.com https://business-api.tiktok.com" : ""}`,
    // The admin previews email HTML in same-origin srcdoc iframes.
    "frame-src 'self' about: https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://m.stripe.network https://pay.google.com",
    "media-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
}

export const CONTENT_SECURITY_POLICY_REPORT_ONLY = csp();
/** The confirmation page has no card fields, so ad pixels may report the completed purchase there. */
export const CHECKOUT_SUCCESS_SECURITY_POLICY = csp(true);

/**
 * Permissions-Policy turns off powerful features the site never uses. It does
 * NOT list clipboard-write or web-share: product pages and Fit Wars use
 * navigator.share and navigator.clipboard. Payment is allowed for the site and
 * for Stripe's card form, which is what shows Apple Pay and Google Pay on
 * /checkout; with payment=() those buttons never appear.
 */
export const PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  `payment=(self "https://js.stripe.com" "https://m.stripe.network" "https://hooks.stripe.com")`,
  "usb=()",
  "bluetooth=()",
  "serial=()",
].join(", ");

export type HeaderEntry = { key: string; value: string };

/** The staging copy must never show up in search results or caches. */
export const STAGING_ROBOTS_VALUE = "noindex, nofollow, noarchive, nosnippet";

/** Same policy, enforced. Sent only on the checkout pages. */
export const CHECKOUT_ENFORCED_HEADERS: HeaderEntry[] = [
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY_REPORT_ONLY },
];

export const CHECKOUT_SUCCESS_ENFORCED_HEADERS: HeaderEntry[] = [
  { key: "Content-Security-Policy", value: CHECKOUT_SUCCESS_SECURITY_POLICY },
];

export const SECURITY_HEADERS: HeaderEntry[] = [
  ...(isStagingSite() ? [{ key: "X-Robots-Tag", value: STAGING_ROBOTS_VALUE }] : []),
  // One year, subdomains included, no preload (preload is the part that cannot be undone).
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
  { key: "Content-Security-Policy-Report-Only", value: CONTENT_SECURITY_POLICY_REPORT_ONLY },
];
