import { timingSafeEqual } from "node:crypto";
import { Receiver } from "@upstash/qstash";

/**
 * Bearer-secret check shared by the /api/cron/* routes.
 *
 * - Secret configured: the Authorization header must be exactly `Bearer <secret>` (constant-time compare).
 * - Secret NOT configured: allowed only outside production, so local development keeps working
 *   but a production deploy that lost its CRON_SECRET stops accepting anonymous calls instead of
 *   silently opening every cron endpoint to the internet.
 */
export function hasCronSecretAccess(authorizationHeader: string | null, env: { CRON_SECRET?: string; NODE_ENV?: string } = process.env): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return env.NODE_ENV !== "production";
  if (!authorizationHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(authorizationHeader);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Verifies a request actually came from QStash (same mechanism already used
 * for the per-brand sync fan-out in app/api/qstash/sync-brand, via
 * QSTASH_CURRENT_SIGNING_KEY / QSTASH_NEXT_SIGNING_KEY) rather than from
 * anyone who happens to know the URL. Cheap to call when the header is
 * absent -- only reaches out to verify when a signature is actually present,
 * so a plain CRON_SECRET-authenticated call (GitHub Actions, or a manual
 * curl) never pays for this.
 *
 * Takes the raw body text (callers should read it once and pass it through,
 * since a Request's body can only be consumed once) -- empty string for the
 * GET requests every /api/cron/* route uses today.
 */
export async function hasQStashSignature(
  signatureHeader: string | null,
  url: string,
  body: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (!signatureHeader) return false;
  const currentSigningKey = env.QSTASH_CURRENT_SIGNING_KEY;
  const nextSigningKey = env.QSTASH_NEXT_SIGNING_KEY;
  if (!currentSigningKey || !nextSigningKey) return false;
  try {
    const receiver = new Receiver({ currentSigningKey, nextSigningKey });
    return await receiver.verify({ signature: signatureHeader, body, url });
  } catch {
    return false;
  }
}

/**
 * The URLs QStash may have signed for this request. QStash signs the exact
 * destination it was given (https://streetdotcom.com/api/cron/...). Behind the
 * reverse proxy the Request's own url can carry the container's internal host
 * (the standalone server binds HOSTNAME=0.0.0.0), which never equals what
 * QStash signed, so a genuine signature was rejected. Try the request's url,
 * then the public site URL (NEXT_PUBLIC_SITE_URL) plus the same path and query.
 * Every candidate is still verified against the signature, so this only
 * changes which host name is compared, never whether a signature is required.
 */
export function qstashCandidateUrls(requestUrl: string, env: Record<string, string | undefined> = process.env): string[] {
  const urls = [requestUrl];
  const site = (env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "");
  if (site) {
    try {
      const parsed = new URL(requestUrl);
      const publicUrl = `${site}${parsed.pathname}${parsed.search}`;
      if (!urls.includes(publicUrl)) urls.push(publicUrl);
    } catch {
      // unparseable request url: only the request's own url is tried
    }
  }
  return urls;
}

export async function isAuthorizedCronRequest(request: Request): Promise<boolean> {
  if (hasCronSecretAccess(request.headers.get("authorization"))) return true;
  const signature = request.headers.get("upstash-signature");
  if (!signature) return false;
  const body = await request.text().catch(() => "");
  const urls = qstashCandidateUrls(request.url);
  for (const url of urls) {
    if (await hasQStashSignature(signature, url, body)) return true;
  }
  // A signature was presented but matched none of the candidate urls: leave one
  // line (no signature or key contents) so a wrong host or rotated key is visible in the logs.
  console.warn("Street cron QStash signature rejected", { triedUrls: urls.map((u) => { try { const x = new URL(u); return `${x.origin}${x.pathname}`; } catch { return "unparseable"; } }) });
  return false;
}
