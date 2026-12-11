/**
 * Which deployment this is, from the public site URL. Staging has its own database, API and service key, so it
 * cannot write to production analytics; this label is a second, visible guard so nobody reads staging numbers
 * as real sales.
 */
export type AppEnvironment = "production" | "staging" | "local";

export function appEnvironment(siteUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): AppEnvironment {
  let host = "";
  try { host = new URL(siteUrl ?? "").hostname.toLowerCase(); } catch { host = ""; }
  if (!host || host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) return "local";
  if (host === "streetdotcom.com" || host === "www.streetdotcom.com") return "production";
  return "staging";
}
