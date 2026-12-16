import { safeFetch } from "@/lib/safe-fetch";
import { currencyRateToUsd } from "@/lib/currency";

/** Keep the catalog session private to one import. Never forward cookies to a redirect. */
export async function catalogMarket(storeUrl: string, request = safeFetch) {
  const initialOrigin = new URL(storeUrl).origin;
  let origin = initialOrigin;
  const jar = new Map<string,string>();
  let locale = "";
  async function read(path: string, body?: string) {
    if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid catalog path");
    const headers: Record<string,string> = {
      "User-Agent": "Mozilla/5.0 (compatible; StreetCatalog/1.0)", Accept: "application/json",
    };
    if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (jar.size) headers.Cookie = Array.from(jar, ([k,v]) => k + "=" + v).join("; ");
    const response = await request(origin + locale + path, {
      method: body ? "POST" : "GET", body, headers, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000),
      allowedRedirectOrigin: origin,
    });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0];
      const i = pair.indexOf("=");
      if (i > 0) jar.set(pair.slice(0,i),pair.slice(i+1));
    }
    return response;
  }
  const selection = await read("/localization", new URLSearchParams({
    form_type: "localization", _method: "put", country_code: "US", return_to: "/cart",
  }).toString());
  if (selection.status === 404 || selection.status === 405) return null;
  if (!selection.ok && ![301,302,303,307,308].includes(selection.status)) throw new Error("US market unavailable. Catalog sync paused.");
  const target = new URL(selection.headers.get("location") || selection.url || "/cart", origin);
  // Brand URLs are frequently entered with (or without) `www`, while the
  // canonical Shopify host uses the other form. Keep that exact registrable
  // domain in the session, but continue rejecting every other origin.
  const initial = new URL(initialOrigin);
  const sameStoreHost = target.protocol === initial.protocol && target.port === initial.port &&
    target.hostname.replace(/^www\./i, "") === initial.hostname.replace(/^www\./i, "");
  if (!sameStoreHost) throw new Error("US market redirected to a different store. Review the brand URL.");
  origin = target.origin;
  if (/^\/[a-zA-Z-]{2,9}\/cart$/.test(target.pathname)) locale = target.pathname.slice(0,-5);
  // Shopify's localization endpoint often returns 200 (rather than a
  // redirect) and sets a country cookie scoped to the localized path, e.g.
  // `localization=US; Path=/en-us`. The cookie itself is not sent to the
  // root `/products.json` URL, so carry that path into every subsequent
  // catalog request explicitly. Without this, a USD visitor can be synced
  // from the store's default EUR market while the checkout uses USD.
  if (!locale) {
    const localizationCookie = selection.headers.getSetCookie().find((line) => /^\s*localization=/i.test(line));
    const path = localizationCookie?.match(/;\s*path=(\/[a-zA-Z]{2,9}(?:-[a-zA-Z]{2,9})?)(?:;|$)/i)?.[1];
    if (path) locale = path;
  }
  const verify = async () => {
    const response = await read("/cart.js");
    const currency = response.ok ? String((await response.json())?.currency ?? "").toUpperCase() : "";
    if (!response.ok || currencyRateToUsd(currency) == null) {
      throw new Error("Could not verify a supported catalog currency. Existing prices retained.");
    }
    return currency;
  };
  await verify();
  return { read, verify };
}
