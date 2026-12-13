/**
 * Cookie consent for visitor measurement.
 *
 * Visitors in Europe, the UK and Switzerland are asked before anything that measures them is stored.
 * Everyone else is measured as before. Where a visitor is comes from Cloudflare's country header, read by
 * /api/consent-region once per day and remembered in the browser. Until it is known, nothing is measured.
 */
export const CONSENT_KEY = "street-consent-v1";
export const CONSENT_REGION_KEY = "street-consent-region-v1";
export const CONSENT_EVENT = "street-consent-change";
export const CONSENT_REGION_TTL_MS = 24 * 3_600_000;

/** What the in-house tracker keeps in the browser, so a "No thanks" can wipe it. */
export const TRACKER_STORAGE_KEYS = ["street-visitor-v1", "street-session-v1", "street-attribution-v1"] as const;
export const TRACKER_COOKIES = ["street_visitor_id", "street_session_id", "street_attribution"] as const;

/** EU and EEA members, the UK and Switzerland. */
const ASK_COUNTRIES = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "IS", "LI", "NO", "GB", "CH",
]);

/** True when a visitor from this country must be asked. A missing or unknown country is asked too. */
export function consentRequiredFor(country: string | null | undefined): boolean {
  const code = (country ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX" || code === "T1") return true;
  return ASK_COUNTRIES.has(code);
}

export type ConsentChoice = "granted" | "denied";
type Store = Pick<Storage, "getItem" | "setItem">;

export function readConsent(store: Store): ConsentChoice | null {
  const value = store.getItem(CONSENT_KEY);
  return value === "granted" || value === "denied" ? value : null;
}

export function writeConsent(store: Store, choice: ConsentChoice): void {
  store.setItem(CONSENT_KEY, choice);
}

export function readRegion(store: Store, nowMs: number): "required" | "not_required" | null {
  try {
    const parsed = JSON.parse(store.getItem(CONSENT_REGION_KEY) ?? "null") as { required?: unknown; at?: unknown } | null;
    if (!parsed || typeof parsed.required !== "boolean" || typeof parsed.at !== "number") return null;
    if (nowMs - parsed.at > CONSENT_REGION_TTL_MS || parsed.at > nowMs + 60_000) return null;
    return parsed.required ? "required" : "not_required";
  } catch {
    return null;
  }
}

export function writeRegion(store: Store, required: boolean, nowMs: number): void {
  store.setItem(CONSENT_REGION_KEY, JSON.stringify({ required, at: nowMs }));
}

/** May the site measure this visitor right now? A saved choice wins, then the region, and an unknown region waits. */
export function trackingAllowedNow(store: Store, nowMs: number): boolean {
  const choice = readConsent(store);
  if (choice) return choice === "granted";
  return readRegion(store, nowMs) === "not_required";
}

/** Should the banner be shown? Only to a visitor who must be asked and has not answered. */
export function needsPrompt(store: Store, nowMs: number): boolean {
  return readConsent(store) === null && readRegion(store, nowMs) === "required";
}
