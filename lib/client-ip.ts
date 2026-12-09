/**
 * The visitor's address, as best the server can tell, for rate limits and consent records.
 *
 * Street sits behind Cloudflare and then our own reverse proxy (Traefik). Traefik does not trust
 * the forwarded headers it receives, so the x-forwarded-for the app sees names Cloudflare's edge
 * server, not the visitor: a shared, changing address that makes per-visitor limits useless.
 * Cloudflare puts the real address in cf-connecting-ip, so that comes first.
 *
 * Never use the left-most x-forwarded-for entry: it is whatever the client sent. When there is no
 * cf-connecting-ip (a direct request), use the right-most entry, the one our own proxy appended.
 * Anything a client can fake past this is only a limiter bypass, never a way into the admin: the
 * admin login also has its own global lockout.
 */
export function clientIpFromHeaders(headers: Pick<Headers, "get">): string {
  const cdnIp = headers.get("cf-connecting-ip")?.trim();
  if (cdnIp) return cdnIp;
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const last = forwardedFor.split(",").map((part) => part.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}
