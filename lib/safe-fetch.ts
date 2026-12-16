// Fetch for URLs an admin typed (brand store addresses). Refuses anything that is not a public https
// site: loopback, private, link-local and cloud-metadata addresses, internal host names, and any
// redirect that lands on one of those. Without this, onboarding a "brand" whose address is
// http://169.254.169.254/ or an internal service on the VPS network would make the server fetch it.
// Node built-ins are fetched at call time (process.getBuiltinModule, Node 22+) instead of imported, because
// some pages import this file through shared catalog code that webpack also bundles for the browser, and a
// top-level `node:` import fails that build. The code only ever runs on the server.

export class UnsafeUrlError extends Error {}

export type SafeFetchOptions = RequestInit & {
  /** Redirects followed, each one re-checked. Default 5. */
  maxRedirects?: number;
  /** Largest response body accepted. Default 5 MB. */
  maxBytes?: number;
  /** If set, every redirect must stay on this origin (allowing its canonical `www` form). */
  allowedRedirectOrigin?: string;
};
export type SafeFetchDeps = {
  resolve?: (hostname: string) => Promise<string[]>;
  fetchImpl?: typeof fetch;
};

/** 4 for a dotted IPv4 address, 6 for an IPv6 literal, 0 for anything else (a host name). */
function isIP(text: string): 0 | 4 | 6 {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return 4;
  if (text.includes(":") && /^[0-9a-f:.]+$/i.test(text) && (text.match(/:/g) ?? []).length >= 2) return 6;
  return 0;
}

function ipv4Parts(address: string): number[] | null {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : null;
}

/** True when the address is on the public internet (not loopback, private, link-local, reserved or multicast). */
export function isPublicAddress(address: string): boolean {
  const text = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(text);
  if (family === 4) {
    const parts = ipv4Parts(text);
    if (!parts) return false;
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
    if (a === 169 && b === 254) return false; // link-local, including 169.254.169.254 metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && c === 0) return false;
    if (a === 192 && b === 0 && c === 2) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false; // multicast and reserved
    return true;
  }
  if (family === 6) {
    const mapped = text.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    const hex = text.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const high = parseInt(hex[1], 16); const low = parseInt(hex[2], 16);
      return isPublicAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    if (text === "::" || text === "::1") return false;
    const first = parseInt(text.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return false; // multicast
    if (text.startsWith("2001:db8") || text.startsWith("2001:0db8")) return false; // documentation
    if (text.startsWith("64:ff9b:")) return false; // NAT64
    return true;
  }
  return false;
}

const BLOCKED_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private)$/i;

async function defaultResolve(hostname: string): Promise<string[]> {
  const dns = (process as unknown as { getBuiltinModule?: (name: string) => typeof import("node:dns/promises") | undefined }).getBuiltinModule?.("node:dns/promises");
  if (!dns) throw new UnsafeUrlError("Address checks are not available on this server.");
  return (await dns.lookup(hostname, { all: true })).map((entry) => entry.address);
}

/** Throws UnsafeUrlError unless the URL is https and every address its host resolves to is public. */
export async function assertSafeUrl(input: string | URL, resolve: (hostname: string) => Promise<string[]> = defaultResolve): Promise<URL> {
  let url: URL;
  try { url = new URL(String(input)); } catch { throw new UnsafeUrlError("Not a valid URL."); }
  if (url.protocol !== "https:") throw new UnsafeUrlError("Only https addresses are allowed.");
  if (url.username || url.password) throw new UnsafeUrlError("Addresses with a username or password are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new UnsafeUrlError("That address is not on the public internet.");
    return url;
  }
  if (!host.includes(".") || BLOCKED_NAME.test(host)) throw new UnsafeUrlError("That host name is not a public website.");
  // Numeric forms such as 2130706433 or 0x7f.1 are normalized to dotted IPs by URL parsing above; anything
  // still ending in a digit label is not a real public name.
  if (/\.\d+$/.test(host)) throw new UnsafeUrlError("That host name is not a public website.");
  let addresses: string[];
  try { addresses = await resolve(host); } catch { throw new UnsafeUrlError("That host name did not resolve."); }
  if (!addresses.length) throw new UnsafeUrlError("That host name did not resolve.");
  if (!addresses.every(isPublicAddress)) throw new UnsafeUrlError("That host name points at a private address.");
  return url;
}

async function capBody(response: Response, maxBytes: number, finalUrl: string): Promise<Response> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) { await response.body?.cancel().catch(() => {}); throw new UnsafeUrlError("The response is too large."); }
  if (!response.body) return response;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new UnsafeUrlError("The response is too large."); }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  const rebuilt = new Response(body, { status: response.status, statusText: response.statusText, headers });
  Object.defineProperty(rebuilt, "url", { value: finalUrl }); // callers read response.url after redirects
  return rebuilt;
}

/**
 * fetch() for admin-typed URLs. Same return value as fetch; throws UnsafeUrlError for a refused address,
 * redirect or oversized body (callers already treat a thrown fetch as "no data").
 * Limit: the name is resolved here and again by fetch, so a host that changes its answer between the
 * two (DNS rebinding) is not caught; the checks stop typed addresses, internal names and redirects.
 */
export async function safeFetch(input: string | URL, init: SafeFetchOptions = {}, deps: SafeFetchDeps = {}): Promise<Response> {
  const { maxRedirects = 5, maxBytes = 5 * 1024 * 1024, allowedRedirectOrigin, ...rest } = init;
  const fetchImpl = deps.fetchImpl ?? fetch;
  let url = await assertSafeUrl(input, deps.resolve);
  for (let hop = 0; ; hop += 1) {
    const response = await fetchImpl(url.toString(), { ...rest, redirect: "manual" });
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      if (hop >= maxRedirects) throw new UnsafeUrlError("Too many redirects.");
      await response.body?.cancel().catch(() => {});
      const nextUrl = await assertSafeUrl(new URL(response.headers.get("location") as string, url), deps.resolve);
      if (allowedRedirectOrigin) {
        const allowed = new URL(allowedRedirectOrigin);
        const sameCanonicalOrigin = nextUrl.protocol === allowed.protocol && nextUrl.port === allowed.port &&
          nextUrl.hostname.replace(/^www\./i, "") === allowed.hostname.replace(/^www\./i, "");
        if (!sameCanonicalOrigin) throw new UnsafeUrlError("Redirect changed origin.");
      }
      url = nextUrl;
      continue;
    }
    return capBody(response, maxBytes, url.toString());
  }
}
