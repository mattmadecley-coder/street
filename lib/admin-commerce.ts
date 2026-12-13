import { getCommerceSettings, saveCommerceSetting, type CommerceSettings } from "@/lib/commerce-settings";
import { supabaseRest } from "@/lib/supabase-rest";

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });

/** "12", "12.5", "$12.50" -> a number of dollars, or null when it is not a plain amount. */
export function parseDollars(raw: unknown): number | null {
  const cleaned = String(raw ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned);
}

const checked = (formData: FormData, key: string) => {
  const raw = formData.get(key);
  return raw === "on" || raw === "true" || raw === "1";
};

export type StoreSettingsInput = {
  checkoutEnabled: boolean;
  markupPct: number;
  returnDays: number;
  supportEmail: string;
  defaultShippingCents: number;
  defaultShippingName: string;
  taxMode?: "off" | "stripe";
  testModeBanner: boolean;
};

/** Reads and checks the Store settings form. Nothing is saved unless every field is valid. */
export function parseStoreSettingsForm(formData: FormData): Parsed<StoreSettingsInput> {
  const markupRaw = String(formData.get("markupPct") ?? "").trim().replace(/%$/, "");
  const markupPct = Number(markupRaw);
  if (markupRaw === "" || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 200) return fail("Markup must be a number from 0 to 200.");

  const returnDays = Number(String(formData.get("returnDays") ?? "").trim());
  if (!Number.isInteger(returnDays) || returnDays < 0 || returnDays > 365) return fail("Return days must be a whole number from 0 to 365.");

  const supportEmail = String(formData.get("supportEmail") ?? "").trim();
  if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(supportEmail)) return fail("That support email does not look right.");

  const shipping = parseDollars(formData.get("defaultShipping"));
  if (shipping === null || shipping > 1000) return fail("Shipping must be an amount like 15.00.");

  const defaultShippingName = String(formData.get("defaultShippingName") ?? "").trim().slice(0, 80) || "Standard shipping";

  return {
    ok: true,
    value: {
      checkoutEnabled: checked(formData, "checkoutEnabled"),
      markupPct: Math.round(markupPct * 100) / 100,
      returnDays,
      supportEmail,
      defaultShippingCents: Math.round(shipping * 100),
      defaultShippingName,
      taxMode: checked(formData, "stripeTax") ? "stripe" : "off",
      testModeBanner: checked(formData, "testModeBanner"),
    },
  };
}

export type BrandSellingInput = {
  /** null means "use the store markup". */
  markupPct: number | null;
  resaleEnabled: boolean;
  /** null means the store's default shipping rate. */
  flatRateCents: number | null;
  flatRateName: string | null;
  /** null means worldwide. */
  shipCountries: string[] | null;
  shipFromCountry: string | null;
  shipDaysMin: number | null;
  shipDaysMax: number | null;
  resaleNote: string | null;
};

export function parseCountries(raw: unknown): string[] | null | "invalid" {
  const parts = String(raw ?? "").toUpperCase().split(/[\s,;]+/).filter(Boolean);
  if (!parts.length || parts.includes("ALL") || parts.includes("WORLDWIDE")) return null;
  if (parts.some((p) => !/^[A-Z]{2}$/.test(p))) return "invalid";
  return [...new Set(parts)].slice(0, 250);
}

/** Reads and checks the form for one brand's selling rules. */
export function parseBrandSellingForm(formData: FormData): Parsed<BrandSellingInput> {
  const markupRaw = String(formData.get("markupPct") ?? "").trim().replace(/%$/, "");
  let markupPct: number | null = null;
  if (markupRaw !== "") {
    markupPct = Number(markupRaw);
    if (!Number.isFinite(markupPct) || markupPct < 0 || markupPct > 200) return fail("Markup must be a number from 0 to 200, or empty to use the store markup.");
    markupPct = Math.round(markupPct * 100) / 100;
  }

  const flatRaw = String(formData.get("flatRate") ?? "").trim();
  let flatRateCents: number | null = null;
  if (flatRaw !== "") {
    const dollars = parseDollars(flatRaw);
    if (dollars === null || dollars > 1000) return fail("Shipping must be an amount like 12.00, or empty to use the store rate.");
    flatRateCents = Math.round(dollars * 100);
  }

  const countries = parseCountries(formData.get("countries"));
  if (countries === "invalid") return fail("Countries must be two-letter codes like US, CA, GB, or empty for worldwide.");

  const fromRaw = String(formData.get("shipFrom") ?? "").trim().toUpperCase();
  if (fromRaw && !/^[A-Z]{2}$/.test(fromRaw)) return fail("Ships-from must be a two-letter country code like US.");

  const days = (key: string): number | null | "bad" => {
    const raw = String(formData.get(key) ?? "").trim();
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 && n <= 120 ? n : "bad";
  };
  const min = days("daysMin");
  const max = days("daysMax");
  if (min === "bad" || max === "bad") return fail("Delivery days must be whole numbers from 1 to 120.");
  if (min !== null && max !== null && min > max) return fail("The first delivery day can not be after the last.");

  const note = String(formData.get("resaleNote") ?? "").trim().slice(0, 300);
  const flatName = String(formData.get("flatName") ?? "").trim().slice(0, 80);

  return {
    ok: true,
    value: {
      markupPct,
      resaleEnabled: checked(formData, "resaleEnabled"),
      flatRateCents,
      flatRateName: flatRateCents === null ? null : flatName || null,
      shipCountries: countries,
      shipFromCountry: fromRaw || null,
      shipDaysMin: min,
      shipDaysMax: max === null && min !== null ? min : max,
      resaleNote: note || null,
    },
  };
}

/** Empty clears the per-item price. Otherwise a dollar amount above zero. */
export function parsePriceOverride(raw: unknown): Parsed<number | null> {
  const text = String(raw ?? "").trim();
  if (text === "") return { ok: true, value: null };
  const dollars = parseDollars(text);
  if (dollars === null || dollars <= 0 || dollars > 100_000) return fail("Enter a price like 129.00, or leave it empty to use the markup.");
  return { ok: true, value: dollars };
}

/** What the margin on an item is: Street price less brand price, as dollars and as a share of the Street price. */
export function marginOf(streetPrice: number, brandPrice: number): { dollars: number; pct: number } {
  const dollars = Math.round((streetPrice - brandPrice) * 100) / 100;
  return { dollars, pct: streetPrice > 0 ? Math.round((dollars / streetPrice) * 1000) / 10 : 0 };
}

export type ActionResult = { ok: boolean; message: string };

/** Re-prices one brand (or the whole store when no id is given) with the database function that applies the markup rules. */
export async function repriceBrand(brandId: string | null): Promise<void> {
  await supabaseRest("rpc/street_reprice", { method: "POST", body: { p_brand: brandId }, prefer: "return=minimal", noStore: true });
}

/** After the store markup changes, only brands without their own markup change price. */
export async function repriceBrandsUsingStoreMarkup(): Promise<number> {
  const brands = await supabaseRest<Array<{ id: string }>>("brands?select=id&markup_pct=is.null&deleted_at=is.null&order=name.asc&limit=1000", { noStore: true });
  for (const brand of brands) await repriceBrand(brand.id);
  return brands.length;
}

export async function saveStoreSettings(input: StoreSettingsInput): Promise<{ markupChanged: boolean }> {
  const before = await getCommerceSettings({ fresh: true });
  const pairs: Array<[string, unknown]> = [
    ["checkout_enabled", input.checkoutEnabled],
    ["markup_pct", input.markupPct],
    ["return_days", input.returnDays],
    ["support_email", input.supportEmail],
    ["default_shipping_cents", input.defaultShippingCents],
    ["default_shipping_name", input.defaultShippingName],
    ["tax_mode", input.taxMode ?? "off"],
    ["test_mode_banner", input.testModeBanner],
  ];
  for (const [key, value] of pairs) await saveCommerceSetting(key, value);
  return { markupChanged: !sameNumber(before.markupPct, input.markupPct) };
}

const sameNumber = (a: number, b: number) => Math.abs(a - b) < 0.0001;

export function describeSettingsChange(before: CommerceSettings, after: StoreSettingsInput): string[] {
  const changes: string[] = [];
  if (before.checkoutEnabled !== after.checkoutEnabled) changes.push(after.checkoutEnabled ? "opened checkout" : "closed checkout");
  if (!sameNumber(before.markupPct, after.markupPct)) changes.push(`store markup ${before.markupPct}% to ${after.markupPct}%`);
  if (before.returnDays !== after.returnDays) changes.push(`return window ${before.returnDays} to ${after.returnDays} days`);
  if (before.supportEmail !== after.supportEmail) changes.push("support email");
  if (before.defaultShippingCents !== after.defaultShippingCents || before.defaultShippingName !== after.defaultShippingName) changes.push("default shipping");
  if (before.taxMode !== (after.taxMode ?? "off")) changes.push(after.taxMode === "stripe" ? "sandbox tax on" : "tax off");
  if (before.testModeBanner !== after.testModeBanner) changes.push(after.testModeBanner ? "test banner on" : "test banner off");
  return changes;
}

export async function saveBrandSelling(brandId: string, input: BrandSellingInput): Promise<ActionResult & { repriced: boolean }> {
  if (!/^[0-9a-f-]{36}$/i.test(brandId)) return { ok: false, message: "Brand not found.", repriced: false };
  const existing = await supabaseRest<Array<{ id: string; markup_pct: number | string | null }>>(`brands?id=eq.${brandId}&select=id,markup_pct&limit=1`, { noStore: true });
  if (!existing[0]) return { ok: false, message: "Brand not found.", repriced: false };
  await supabaseRest(`brands?id=eq.${brandId}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: {
      markup_pct: input.markupPct,
      resale_enabled: input.resaleEnabled,
      ship_flat_rate_cents: input.flatRateCents,
      ship_flat_rate_name: input.flatRateName,
      ship_countries: input.shipCountries,
      ship_from_country: input.shipFromCountry,
      ship_days_min: input.shipDaysMin,
      ship_days_max: input.shipDaysMax,
      resale_note: input.resaleNote,
    },
  });
  const before = existing[0].markup_pct === null ? null : Number(existing[0].markup_pct);
  const markupChanged = before !== input.markupPct && !(before !== null && input.markupPct !== null && sameNumber(before, input.markupPct));
  if (markupChanged) await repriceBrand(brandId);
  return { ok: true, message: markupChanged ? "Saved. Prices for this brand were updated." : "Saved.", repriced: markupChanged };
}

/** Sets or clears one product's own Street price, then re-prices that product's brand so every size follows. */
export async function savePriceOverride(productId: string, price: number | null): Promise<ActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "Product not found." };
  const rows = await supabaseRest<Array<{ id: string; brand_id: string }>>(`products?id=eq.${productId}&select=id,brand_id&limit=1`, { noStore: true });
  if (!rows[0]) return { ok: false, message: "Product not found." };
  await supabaseRest(`products?id=eq.${productId}`, { method: "PATCH", prefer: "return=minimal", body: { street_price_override: price } });
  await repriceBrand(rows[0].brand_id);
  return { ok: true, message: price === null ? "Back to the markup price." : `Price set to $${price.toFixed(2)}.` };
}

export type BrandHealthRow = { id: string; slug: string; name: string; resale_enabled: boolean | null };
export type BrandHealthStatus = { lastStatus: "running" | "success" | "failed" | null; lastFailureKind: "protected_storefront" | "error" | null };
export type BrandToStop<T> = T & { reason: "closed" | "failed" };

/**
 * Brands still on sale whose latest import failed. A password page or closed store ("closed") is clear cut;
 * any other failure ("failed") may just be a bad day, so the screen only ticks the closed ones.
 */
export function brandsToStopSelling<T extends BrandHealthRow>(brands: T[], statuses: Map<string, BrandHealthStatus>): Array<BrandToStop<T>> {
  const out: Array<BrandToStop<T>> = [];
  for (const brand of brands) {
    if (brand.resale_enabled === false) continue;
    const status = statuses.get(brand.slug);
    if (!status || status.lastStatus !== "failed") continue;
    out.push({ ...brand, reason: status.lastFailureKind === "protected_storefront" ? "closed" : "failed" });
  }
  return out.sort((a, b) => (a.reason === b.reason ? a.name.localeCompare(b.name) : a.reason === "closed" ? -1 : 1));
}

/** Switches the given brands off for sale and returns their names. Anything that is not a brand id is ignored. */
export async function stopSellingBrands(ids: string[]): Promise<string[]> {
  const clean = [...new Set(ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 200);
  if (!clean.length) return [];
  const rows = await supabaseRest<Array<{ name: string }>>(`brands?id=in.(${clean.join(",")})&select=name`, { method: "PATCH", prefer: "return=representation", body: { resale_enabled: false }, noStore: true });
  return rows.map((row) => row.name);
}
// ---- Per-item shipping rule -------------------------------------------------------------------------------

export type ProductShippingInput =
  | { mode: "auto" }
  | { mode: "manual"; type: "in_stock" | "preorder" | "made_to_order"; daysMin: number | null; daysMax: number | null; note: string | null };

/** The form's "How it ships" choice: Automatic, or one of three set-by-hand rules with an optional wait and note. */
export function parseProductShippingForm(formData: FormData): Parsed<ProductShippingInput> {
  const mode = String(formData.get("shipMode") ?? "auto");
  if (mode === "auto") return { ok: true, value: { mode: "auto" } };
  if (mode !== "in_stock" && mode !== "preorder" && mode !== "made_to_order") return fail("Pick how this item ships.");
  const days = (key: string): number | null | "bad" => {
    const text = String(formData.get(key) ?? "").trim();
    if (text === "") return null;
    if (!/^\d{1,3}$/.test(text)) return "bad";
    const value = Number(text);
    return value > 365 ? "bad" : value;
  };
  const daysMin = days("shipDaysMin");
  const daysMax = days("shipDaysMax");
  if (daysMin === "bad" || daysMax === "bad") return fail("Days must be whole numbers from 0 to 365.");
  if (daysMin !== null && daysMax !== null && daysMin > daysMax) return fail("The first number of days cannot be bigger than the second.");
  const note = String(formData.get("shipNote") ?? "").trim().replace(/\s+/g, " ");
  if (note.length > 200) return fail("Keep the note under 200 characters.");
  // One number alone means exactly that many days.
  const min = daysMin ?? daysMax;
  const max = daysMax ?? daysMin;
  return { ok: true, value: { mode: "manual", type: mode, daysMin: min, daysMax: max, note: note || null } };
}

/** What gets written to the product. Automatic only releases the hand-set rule; the next sync fills the rest in again. */
export function productShippingColumns(input: ProductShippingInput): Record<string, unknown> {
  if (input.mode === "auto") return { ship_manual_override: false };
  return {
    fulfillment_type: input.type,
    ship_days_min: input.daysMin,
    ship_days_max: input.daysMax,
    ship_date_text: null,
    ship_note: input.note,
    ship_window_source: "manual",
    ship_confidence: "high",
    ship_needs_review: false,
    ship_manual_override: true,
  };
}

export async function saveProductShipping(productId: string, input: ProductShippingInput): Promise<ActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "Product not found." };
  const rows = await supabaseRest<Array<{ id: string }>>(`products?id=eq.${productId}&select=id&limit=1`, { noStore: true });
  if (!rows[0]) return { ok: false, message: "Product not found." };
  await supabaseRest(`products?id=eq.${productId}`, { method: "PATCH", prefer: "return=minimal", body: productShippingColumns(input) });
  return { ok: true, message: input.mode === "auto" ? "Shipping is automatic again." : "Shipping rule saved." };
}