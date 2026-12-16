import { applyVerifiedCosts } from "@/lib/market-cost";
import { calculateTax } from "@/lib/stripe-tax";
import { cleanShipTo } from "@/lib/orders";
import { supabaseRest } from "@/lib/supabase-rest";
import { getCommerceSettings, type CommerceSettings } from "@/lib/commerce-settings";
import { getShippingQuote } from "@/lib/shipping-quote";
import { isKeptOutOfStore } from "@/lib/store-rules";
import { cleanTitle } from "@/lib/product-text";
import {
  fallbackShipping, finishQuote, normalizeCountry, planCart, MAX_LINE_QUANTITY,
  type CartLineInput, type Destination, type ProductRecord, type Quote, type QuoteGroup, type ShippingChoice,
} from "@/lib/checkout-quote";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_CART_LINES = 40;

type ProductRow = {
  street_price_override: number | string | null;
  id: string; handle: string; title: string; description: string | null; tags: string[] | null; source_url: string; primary_image_url: string | null;
  price: string | number; street_price: string | number | null; stock_status: "in_stock" | "sold_out"; is_active: boolean; is_hidden: boolean; deleted_at: string | null; street_category?: string | null;
  fulfillment_type: string | null; ship_days_min: number | null; ship_days_max: number | null; ship_note: string | null; ship_manual_override: boolean | null;
  brands: {
    markup_pct: number | string | null;
    slug: string; name: string; store_url: string; is_active: boolean; deleted_at: string | null; resale_enabled: boolean | null; ship_countries: string[] | null;
    ship_flat_rate_cents: number | null; ship_flat_rate_name: string | null; ship_days_min: number | null; ship_days_max: number | null;
  };
  product_variants: Array<{ external_id: string; title: string | null; price: string | number; street_price: string | number | null; street_compare_at_price: string | number | null; available: boolean; image_url: string | null }> | null;
};

const SELECT = [
  "id,handle,title,description,tags,source_url,primary_image_url,price,street_price,street_price_override,stock_status,is_active,is_hidden,deleted_at,street_category",
  "fulfillment_type,ship_days_min,ship_days_max,ship_note,ship_manual_override",
  "brands!inner(markup_pct,slug,name,store_url,is_active,deleted_at,resale_enabled,ship_countries,ship_flat_rate_cents,ship_flat_rate_name,ship_days_min,ship_days_max)",
  "product_variants(external_id,title,price,street_price,street_compare_at_price,available,image_url)",
].join(",");

const FULFILLMENT_TYPES = new Set(["in_stock", "preorder", "made_to_order", "sold_out", "unknown"]);
const num = (value: string | number | null | undefined) => (value == null ? null : Number(value));

export function toProductRecord(row: ProductRow): ProductRecord {
  return {
    id: row.id,
    handle: row.handle,
    title: cleanTitle(row.title, row.brands.name) || row.title,
    description: row.description ?? "",
    tags: row.tags ?? [],
    sourceUrl: row.source_url,
    image: row.primary_image_url,
    price: Number(row.price),
    priceOverride: num(row.street_price_override),
    streetPrice: num(row.street_price),
    stockStatus: row.stock_status,
    active: row.is_active,
    hidden: row.is_hidden || isKeptOutOfStore(row.street_category),
    deleted: Boolean(row.deleted_at) || Boolean(row.brands.deleted_at),
    stored: {
      type: row.fulfillment_type && FULFILLMENT_TYPES.has(row.fulfillment_type) ? (row.fulfillment_type as ProductRecord["stored"]["type"]) : null,
      shipDaysMin: row.ship_days_min,
      shipDaysMax: row.ship_days_max,
      note: row.ship_note,
      manual: Boolean(row.ship_manual_override),
    },
    brand: {
      slug: row.brands.slug,
      markupPct: num(row.brands.markup_pct),
      name: row.brands.name,
      storeUrl: row.brands.store_url,
      active: row.brands.is_active,
      resaleEnabled: row.brands.resale_enabled !== false,
      shipCountries: row.brands.ship_countries && row.brands.ship_countries.length ? row.brands.ship_countries : null,
      flatRateCents: row.brands.ship_flat_rate_cents,
      flatRateName: row.brands.ship_flat_rate_name,
      shipDaysMin: row.brands.ship_days_min,
      shipDaysMax: row.brands.ship_days_max,
    },
    variants: (row.product_variants ?? []).map((variant) => ({
      externalId: variant.external_id,
      title: variant.title ?? "",
      price: Number(variant.price),
      streetPrice: num(variant.street_price),
      streetCompareAtPrice: num(variant.street_compare_at_price),
      available: variant.available,
      imageUrl: variant.image_url,
    })),
  };
}

export async function loadProducts(ids: string[]): Promise<ProductRecord[]> {
  const clean = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (!clean.length) return [];
  const rows = await supabaseRest<ProductRow[]>(`products?id=in.(${clean.join(",")})&select=${SELECT}`, { noStore: true });
  return rows.map(toProductRecord);
}

/** Cleans what the browser sent. Anything unusable is dropped; the server never trusts a price from the browser. */
export function cleanCart(raw: unknown): CartLineInput[] {
  if (!Array.isArray(raw)) return [];
  const lines: CartLineInput[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, MAX_CART_LINES)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const productId = typeof e.productId === "string" ? e.productId : "";
    if (!UUID.test(productId)) continue;
    const variantId = typeof e.variantId === "string" && e.variantId.trim() && e.variantId.length <= 40 ? e.variantId.trim() : null;
    const quantity = Math.floor(Number(e.quantity));
    const identity = `${productId}:${variantId ?? ""}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    lines.push({
      productId,
      variantId,
      quantity: Number.isFinite(quantity) ? Math.min(Math.max(quantity, 0), 99) : 0,
      note: typeof e.note === "string" ? e.note : null,
      seenPriceCents: Number.isFinite(Number(e.seenPriceCents)) ? Math.round(Number(e.seenPriceCents)) : null,
    });
  }
  return lines;
}

export function cleanDestination(raw: unknown): Destination {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    country: normalizeCountry(typeof d.country === "string" ? d.country : undefined),
    state: typeof d.state === "string" ? d.state.trim().slice(0, 40) : undefined,
    postalCode: typeof d.postalCode === "string" ? d.postalCode.trim().slice(0, 20) : undefined,
  };
}

export async function priceShipping(groups: QuoteGroup[], products: ProductRecord[], destination: Destination, settings: CommerceSettings, fresh = false): Promise<Record<string, ShippingChoice | null>> {
  const byBrand = new Map(products.map((product) => [product.brand.slug, product.brand]));
  const entries = await Promise.all(groups.map(async (group): Promise<[string, ShippingChoice | null]> => {
    const brand = byBrand.get(group.brandSlug)!;
    // A brand-specific flat rate wins, otherwise use the store's configured
    // default. A broken brand cart should not strand a paid checkout.
    const fallback = fallbackShipping(brand, settings);
    const numericItems = group.lines.every((line) => line.variantId && /^\d+$/.test(line.variantId));
    const hasPostalCode = Boolean(destination.postalCode);
    const hasValidPostalCode = Boolean(destination.postalCode) && (destination.country !== "US" || /^\d{5}(-\d{4})?$/.test(destination.postalCode!));
    if (hasPostalCode && !hasValidPostalCode) return [group.brandSlug, null];
    if (!numericItems) return [group.brandSlug, hasValidPostalCode ? fallback : null];
    try {
      const result = await getShippingQuote({
        fresh,
        fallback: hasValidPostalCode ? { name: fallback.name, priceCents: fallback.cents } : null,
        verifyCostsOnly: !hasPostalCode,
        storeUrl: group.storeUrl,
        items: group.lines.map((line) => ({ variantId: line.variantId as string, quantity: Math.min(line.quantity, MAX_LINE_QUANTITY) })),
        address: { country: destination.country, province: destination.state, zip: destination.postalCode ?? "" },
      });
      if (result.status !== "ok") return [group.brandSlug, hasValidPostalCode ? fallback : null];
      // Brand rates carry a fresh merchandise price snapshot. Apply it before
      // the second plan so the shopper sees the same price they will pay.
      if (result.costs && !applyVerifiedCosts(group, products, result.costs, settings.markupPct)) return [group.brandSlug, hasValidPostalCode ? fallback : null];
      if (!hasPostalCode) return [group.brandSlug, null];
      if (result.source === "fallback") return [group.brandSlug, fallback];
      if (result.options[0]) {
        const best = result.options[0];
        return [group.brandSlug, { name: best.name, cents: best.priceCents, source: "brand_rates", daysMin: best.transitDaysMin, daysMax: best.transitDaysMax }];
      }
      // A provider can answer successfully without returning a usable rate.
      // Keep the order purchasable by applying the configured store fallback.
      return [group.brandSlug, fallback];
    } catch {
      // Provider failures must not strand an otherwise valid paid checkout.
      return [group.brandSlug, hasValidPostalCode ? fallback : null];
    }
    return [group.brandSlug, null];
  }));
  // Never leave a valid, addressed group without a shipping choice. Some
  // providers return an apparently successful response with no usable rate,
  // and a few integrations can fail outside the try/catch boundary above.
  // The configured store fallback keeps the order purchasable in either case.
  const priced = Object.fromEntries(entries);
  if (hasValidDestination(destination)) {
    for (const group of groups) {
      if (!priced[group.brandSlug]) {
        const brand = byBrand.get(group.brandSlug);
        if (brand) priced[group.brandSlug] = fallbackShipping(brand, settings);
      }
    }
  }
  return priced;
}

/**
 * Final safety net for addressed carts. Keep this at the quote boundary as
 * well as inside the provider loop: a provider can return an empty/partial
 * result and an addressed shopper must still receive a deterministic $8
 * shipping choice instead of a checkout-blocking error.
 */
function ensureAddressedShipping(
  groups: QuoteGroup[],
  products: ProductRecord[],
  destination: Destination,
  settings: CommerceSettings,
  shipping: Record<string, ShippingChoice | null>,
): Record<string, ShippingChoice | null> {
  if (!hasValidDestination(destination)) return shipping;
  const byBrand = new Map(products.map((product) => [product.brand.slug, product.brand]));
  const completed = { ...shipping };
  for (const group of groups) {
    if (completed[group.brandSlug]) continue;
    const brand = byBrand.get(group.brandSlug);
    if (brand) completed[group.brandSlug] = fallbackShipping(brand, settings);
  }
  return completed;
}

function hasValidDestination(destination: Destination): boolean {
  return Boolean(destination.postalCode) && (destination.country !== "US" || /^\d{5}(-\d{4})?$/.test(destination.postalCode!));
}

/** The whole server-side price: load, validate, price shipping, total. */
export async function computeQuote(cartRaw: unknown, destinationRaw: unknown, options: { settings?: CommerceSettings; freshShipping?: boolean } = {}): Promise<{ taxCalculationId?: string; quote: Quote; products: ProductRecord[]; settings: CommerceSettings; cart: CartLineInput[]; destination: Destination }> {
  const settings = options.settings ?? await getCommerceSettings({ fresh: options.freshShipping });
  const cart = cleanCart(cartRaw).filter((line) => line.quantity > 0);
  const destination = cleanDestination(destinationRaw);
  const products = await loadProducts(cart.map((line) => line.productId));
  const initial = planCart(cart, products, destination.country);
  const pricedShipping = initial.groups.length ? await priceShipping(initial.groups, products, destination, settings, options.freshShipping) : {};
  const shipping = ensureAddressedShipping(initial.groups, products, destination, settings, pricedShipping);
  const planned = planCart(cart, products, destination.country);
  const quote = finishQuote(planned, shipping, destination.country, 0, settings);
  const address = settings.taxMode === "stripe" ? cleanShipTo(destinationRaw) : null;
  if (address && !quote.issues.length && quote.lines.length) {
    const tax = await calculateTax(quote, address);
    return { taxCalculationId: tax.id, quote: finishQuote(planned, shipping, destination.country, tax.cents, settings), products, settings, cart, destination };
  }
  return { quote, products, settings, cart, destination };
}
