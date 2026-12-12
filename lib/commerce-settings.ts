import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";

/**
 * Store-wide selling settings (table commerce_settings, service role only). One place decides whether
 * checkout is open, how long returns last and what shipping costs when a brand gives no rate.
 */
export type CommerceSettings = {
  /** The kill switch. Off hides Buy now / Checkout and the checkout API refuses new orders. */
  checkoutEnabled: boolean;
  returnDays: number;
  supportEmail: string;
  /** "off" charges no tax; "stripe" asks Stripe Tax (needs registrations first). */
  taxMode: "off" | "stripe";
  defaultShippingCents: number;
  defaultShippingName: string;
  /** Shows a "test payments only" strip while Stripe is in test mode. */
  testModeBanner: boolean;
  markupPct: number;
};

export const DEFAULT_COMMERCE_SETTINGS: CommerceSettings = {
  checkoutEnabled: true,
  returnDays: 30,
  supportEmail: "",
  taxMode: "off",
  defaultShippingCents: 1500,
  defaultShippingName: "Standard shipping",
  testModeBanner: true,
  markupPct: 20,
};

export type SettingRow = { key: string; value: unknown };

const asBool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : fallback);
const asInt = (value: unknown, fallback: number, min: number, max: number) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const asText = (value: unknown, fallback: string, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : fallback);

/** Pure: turns database rows into settings, falling back to the default for anything missing or malformed. */
export function parseCommerceSettings(rows: SettingRow[]): CommerceSettings {
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const d = DEFAULT_COMMERCE_SETTINGS;
  const markup = Number(map.get("markup_pct"));
  return {
    checkoutEnabled: asBool(map.get("checkout_enabled"), d.checkoutEnabled),
    returnDays: asInt(map.get("return_days"), d.returnDays, 0, 365),
    supportEmail: asText(map.get("support_email"), d.supportEmail, 160),
    taxMode: map.get("tax_mode") === "stripe" ? "stripe" : "off",
    defaultShippingCents: asInt(map.get("default_shipping_cents"), d.defaultShippingCents, 0, 100_000),
    defaultShippingName: asText(map.get("default_shipping_name"), d.defaultShippingName, 80) || d.defaultShippingName,
    testModeBanner: asBool(map.get("test_mode_banner"), d.testModeBanner),
    markupPct: Number.isFinite(markup) && markup >= 0 && markup <= 200 ? markup : d.markupPct,
  };
}

const CACHE_MS = 10_000;
let cached: { at: number; value: CommerceSettings } | null = null;

/** Next throws this to say "this page cannot be built ahead of time". It must reach Next, never be swallowed here. */
function isDynamicUsage(error: unknown): boolean {
  return typeof error === "object" && error !== null && String((error as { digest?: unknown }).digest ?? "").includes("DYNAMIC_SERVER_USAGE");
}

/**
 * `cached: true` is for pages built ahead of time (the product page): it reads through the shared catalog cache,
 * which the admin refreshes when store settings change, instead of forcing the page to render on every visit.
 * Otherwise settings are read fresh at most every 10 seconds per server, so a switch in the admin takes effect almost at once.
 */
export async function getCommerceSettings(options: { fresh?: boolean; cached?: boolean } = {}): Promise<CommerceSettings> {
  if (!options.fresh && !options.cached && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  if (!hasSupabaseCatalog()) return DEFAULT_COMMERCE_SETTINGS;
  try {
    const rows = await supabaseRest<SettingRow[]>("commerce_settings?select=key,value", options.cached ? { revalidateSeconds: 300 } : { noStore: true });
    const value = parseCommerceSettings(rows);
    if (!options.cached) cached = { at: Date.now(), value };
    return value;
  } catch (error) {
    if (isDynamicUsage(error)) throw error;
    console.error("Street commerce settings read failed", error);
    // Never guess when the settings cannot be read: keep the last good copy, else keep selling closed.
    return cached?.value ?? { ...DEFAULT_COMMERCE_SETTINGS, checkoutEnabled: false };
  }
}

export async function saveCommerceSetting(key: string, value: unknown): Promise<void> {
  await supabaseRest("commerce_settings?on_conflict=key", {
    method: "POST",
    body: { key, value, updated_at: new Date().toISOString() },
    prefer: "resolution=merge-duplicates,return=minimal",
  });
  cached = null;
}

export function clearCommerceSettingsCache() {
  cached = null;
}
