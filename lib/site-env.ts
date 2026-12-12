/**
 * Which copy of the site is this? Staging must never be indexed, must not send
 * numbers to the real analytics property, and must never take real money, so
 * several places ask the same question. The answer comes from the site address
 * (NEXT_PUBLIC_SITE_URL) so there is no extra setting to forget; STREET_ENV can
 * force it either way.
 */
export function siteHostname(siteUrl = process.env.NEXT_PUBLIC_SITE_URL): string {
  try {
    return new URL(siteUrl ?? "").hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isStagingSite(siteUrl = process.env.NEXT_PUBLIC_SITE_URL, override = process.env.STREET_ENV): boolean {
  const forced = override?.trim().toLowerCase();
  if (forced === "staging") return true;
  if (forced === "production") return false;
  const host = siteHostname(siteUrl);
  return host.startsWith("staging.") || host.includes(".staging.") || host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1";
}
