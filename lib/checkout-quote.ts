import { extractFulfillment, type FulfillmentType } from "@/lib/fulfillment";
import { streetPrices } from "@/lib/pricing";
import type { CommerceSettings } from "@/lib/commerce-settings";
import { processingFeeFor } from "@/lib/processing-fee";

/**
 * The checkout price list. Everything the shopper is charged is worked out here, on the server, from the
 * database: the browser only says which products, which size and how many. Pure functions (no network),
 * so every rule is tested.
 */
export const MAX_LINE_QUANTITY = 10;
export const MAX_NOTE_LENGTH = 300;
export const UNKNOWN_SHIPPING_CENTS = 800;

export type CartLineInput = {
  productId: string;
  variantId?: string | null;
  quantity: number;
  /** Shopper's note for this item ("size not listed: medium please"). */
  note?: string | null;
  /** The Street price (cents) the shopper saw. Used only to tell them when it went up. */
  seenPriceCents?: number | null;
};

export type Destination = { country: string; state?: string; postalCode?: string };

export type BrandRules = {
  markupPct?: number | null;
  slug: string;
  name: string;
  storeUrl: string;
  active: boolean;
  resaleEnabled: boolean;
  /** Upper-case ISO country codes the brand ships to; null = anywhere. */
  shipCountries: string[] | null;
  flatRateCents: number | null;
  flatRateName: string | null;
  shipDaysMin: number | null;
  shipDaysMax: number | null;
};

export type VariantRecord = { externalId: string; title: string; price: number; streetPrice: number | null; streetCompareAtPrice: number | null; available: boolean; imageUrl: string | null };

export type ProductRecord = {
  priceOverride?: number | null;
  id: string;
  handle: string;
  title: string;
  description: string;
  tags: string[];
  sourceUrl: string;
  image: string | null;
  price: number;
  streetPrice: number | null;
  stockStatus: "in_stock" | "sold_out";
  active: boolean;
  hidden: boolean;
  deleted: boolean;
  /** Stored fulfilment facts (a person's edits win over what is read from the text). */
  stored: { type: FulfillmentType | null; shipDaysMin: number | null; shipDaysMax: number | null; note: string | null; manual: boolean };
  brand: BrandRules;
  variants: VariantRecord[];
};

export type Fulfillment = { type: FulfillmentType; shipDaysMin: number | null; shipDaysMax: number | null; note: string | null };

export type QuoteLine = {
  productId: string;
  variantId: string | null;
  slug: string;
  title: string;
  variantLabel: string;
  brandSlug: string;
  brandName: string;
  image: string | null;
  sourceUrl: string;
  quantity: number;
  unitCents: number;
  brandUnitCents: number;
  lineCents: number;
  note: string;
  fulfillment: Fulfillment;
  /** Largest quantity accepted for this line. */
  maxQuantity: number;
};

export type ShippingChoice = { name: string; cents: number; source: "brand_rates" | "flat" | "default"; daysMin: number | null; daysMax: number | null };

export type QuoteGroup = {
  brandSlug: string;
  brandName: string;
  storeUrl: string;
  lines: QuoteLine[];
  subtotalCents: number;
  brandSubtotalCents: number;
  shipping: ShippingChoice | null;
};

export type IssueCode =
  | "empty" | "not_found" | "choose_size" | "sold_out" | "unavailable" | "country" | "quantity" | "shipping" | "closed";

export type QuoteIssue = { code: IssueCode; message: string; productId?: string; variantId?: string | null; brandSlug?: string };
export type PriceIncrease = { productId: string; variantId: string | null; title: string; fromCents: number; toCents: number };

export type Quote = {
  lines: QuoteLine[];
  groups: QuoteGroup[];
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  processingFeeCents: number;
  totalCents: number;
  country: string;
  /** Blocking problems. An empty list means the order can be paid. */
  issues: QuoteIssue[];
  priceIncreases: PriceIncrease[];
  hasPreorder: boolean;
  /** True for an address outside the US: buyers pay import duties and taxes on delivery. */
  dutiesApply: boolean;
};

export const cents = (dollars: number | string) => Math.round(Number(dollars) * 100);

export function normalizeCountry(country: string | undefined | null): string {
  const code = (country ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "US";
}

export function brandShipsTo(brand: BrandRules, country: string): boolean {
  if (!brand.shipCountries || brand.shipCountries.length === 0) return true;
  return brand.shipCountries.map((c) => c.toUpperCase()).includes(country.toUpperCase());
}

export function fulfillmentFor(product: ProductRecord, variantAvailable: boolean): Fulfillment {
  const found = extractFulfillment({ title: product.title, tags: product.tags, description: product.description, variantAvailability: [variantAvailable] });
  const stored = product.stored;
  if (stored.manual && stored.type) {
    return { type: stored.type, shipDaysMin: stored.shipDaysMin, shipDaysMax: stored.shipDaysMax, note: stored.note };
  }
  return {
    type: found.type,
    shipDaysMin: found.shipDaysMin ?? stored.shipDaysMin ?? product.brand.shipDaysMin,
    shipDaysMax: found.shipDaysMax ?? stored.shipDaysMax ?? product.brand.shipDaysMax,
    note: found.note ?? stored.note,
  };
}

function variantLabel(variant: VariantRecord | null): string {
  if (!variant) return "";
  const title = variant.title.trim();
  return title && title.toLowerCase() !== "default title" ? title : "";
}

export type PlannedCart = { lines: QuoteLine[]; groups: QuoteGroup[]; issues: QuoteIssue[]; priceIncreases: PriceIncrease[]; hasPreorder: boolean };

/** Turns the shopper's cart into priced lines grouped by brand, and lists everything that stops it being bought. */
export function planCart(cart: CartLineInput[], products: ProductRecord[], country: string): PlannedCart {
  const issues: QuoteIssue[] = [];
  const priceIncreases: PriceIncrease[] = [];
  const lines: QuoteLine[] = [];
  let hasPreorder = false;
  if (!cart.length) return { lines, groups: [], issues: [{ code: "empty", message: "Your cart is empty." }], priceIncreases, hasPreorder };

  const byId = new Map(products.map((product) => [product.id, product]));
  const seen = new Set<string>();
  for (const item of cart) {
    const product = byId.get(item.productId);
    const variantKey = item.variantId ?? null;
    const identity = `${item.productId}:${variantKey ?? ""}`;
    if (seen.has(identity)) continue; // the same item twice is one line; the cart merges quantities before sending
    seen.add(identity);

    if (!product || product.deleted || !product.active || product.hidden) {
      issues.push({ code: "not_found", message: "An item in your cart is no longer for sale.", productId: item.productId, variantId: variantKey });
      continue;
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_LINE_QUANTITY) {
      issues.push({ code: "quantity", message: `${product.title}: you can order 1 to ${MAX_LINE_QUANTITY} of an item.`, productId: product.id, variantId: variantKey });
      continue;
    }
    const brand = product.brand;
    if (!brand.active || !brand.resaleEnabled) {
      issues.push({ code: "unavailable", message: `${product.title} is not available right now.`, productId: product.id, variantId: variantKey, brandSlug: brand.slug });
      continue;
    }
    if (!brandShipsTo(brand, country)) {
      issues.push({ code: "country", message: `${brand.name} does not ship to your country.`, productId: product.id, variantId: variantKey, brandSlug: brand.slug });
      continue;
    }

    let variant: VariantRecord | null = null;
    if (product.variants.length) {
      variant = variantKey ? product.variants.find((v) => v.externalId === variantKey) ?? null : product.variants.length === 1 ? product.variants[0] : null;
      if (!variant) {
        issues.push({ code: variantKey ? "not_found" : "choose_size", message: variantKey ? `${product.title}: that size is no longer listed.` : `${product.title}: choose a size.`, productId: product.id, variantId: variantKey });
        continue;
      }
      if (!variant.available) {
        issues.push({ code: "sold_out", message: `${product.title}${variantLabel(variant) ? ` (${variantLabel(variant)})` : ""} is sold out.`, productId: product.id, variantId: variant.externalId });
        continue;
      }
    } else if (product.stockStatus === "sold_out") {
      issues.push({ code: "sold_out", message: `${product.title} is sold out.`, productId: product.id, variantId: null });
      continue;
    }

    const prices = streetPrices({
      price: variant?.price ?? product.price,
      street_price: variant ? variant.streetPrice ?? product.streetPrice : product.streetPrice,
    });
    const unitCents = cents(prices.price);
    const brandUnitCents = cents(prices.brandPrice);
    if (unitCents <= 0) {
      issues.push({ code: "unavailable", message: `${product.title} is not available right now.`, productId: product.id, variantId: variantKey, brandSlug: brand.slug });
      continue;
    }
    const fulfillment = fulfillmentFor(product, variant ? variant.available : product.stockStatus === "in_stock");
    if (fulfillment.type === "preorder" || fulfillment.type === "made_to_order") hasPreorder = true;
    const effectiveVariantId = variant?.externalId ?? null;
    if (typeof item.seenPriceCents === "number" && item.seenPriceCents > 0 && unitCents > item.seenPriceCents) {
      priceIncreases.push({ productId: product.id, variantId: effectiveVariantId, title: product.title, fromCents: item.seenPriceCents, toCents: unitCents });
    }
    lines.push({
      productId: product.id,
      variantId: effectiveVariantId,
      slug: `${brand.slug}--${product.handle}`,
      title: product.title,
      variantLabel: variantLabel(variant),
      brandSlug: brand.slug,
      brandName: brand.name,
      image: variant?.imageUrl || product.image,
      sourceUrl: product.sourceUrl,
      quantity: item.quantity,
      unitCents,
      brandUnitCents,
      lineCents: unitCents * item.quantity,
      note: (item.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LENGTH),
      fulfillment,
      maxQuantity: MAX_LINE_QUANTITY,
    });
  }

  const groups = new Map<string, QuoteGroup>();
  for (const line of lines) {
    const product = byId.get(line.productId)!;
    const group = groups.get(line.brandSlug) ?? { brandSlug: line.brandSlug, brandName: line.brandName, storeUrl: product.brand.storeUrl, lines: [], subtotalCents: 0, brandSubtotalCents: 0, shipping: null };
    group.lines.push(line);
    group.subtotalCents += line.lineCents;
    group.brandSubtotalCents += line.brandUnitCents * line.quantity;
    groups.set(line.brandSlug, group);
  }
  return { lines, groups: [...groups.values()], issues, priceIncreases, hasPreorder };
}

/** The shipping to charge when the brand's own rate cannot be fetched: its flat rate, else the store default. */
export function fallbackShipping(brand: Pick<BrandRules, "flatRateCents" | "flatRateName" | "shipDaysMin" | "shipDaysMax">, settings: Pick<CommerceSettings, "defaultShippingCents" | "defaultShippingName">): ShippingChoice {
  if (brand.flatRateCents != null) {
    return { name: brand.flatRateName?.trim() || "Standard shipping", cents: brand.flatRateCents, source: "flat", daysMin: brand.shipDaysMin, daysMax: brand.shipDaysMax };
  }
  return { name: "Standard shipping", cents: UNKNOWN_SHIPPING_CENTS, source: "default", daysMin: brand.shipDaysMin, daysMax: brand.shipDaysMax };
}

/** Adds shipping and tax to a planned cart and returns the figures the shopper sees and pays. */
export function finishQuote(planned: PlannedCart, shipping: Record<string, ShippingChoice | null>, country: string, taxCents = 0, settings?: Pick<CommerceSettings, "checkoutEnabled">): Quote {
  const issues = [...planned.issues];
  if (settings && !settings.checkoutEnabled) issues.unshift({ code: "closed", message: "Checkout is closed right now. Please try again soon." });
  const groups = planned.groups.map((group) => ({ ...group, shipping: shipping[group.brandSlug] ?? null }));
  for (const group of groups) {
    if (!group.shipping) issues.push({ code: "shipping", message: `We couldn’t confirm the price and delivery for ${group.brandName}. Try again or remove those items.`, brandSlug: group.brandSlug });
  }
  const subtotalCents = groups.reduce((sum, group) => sum + group.subtotalCents, 0);
  const shippingCents = groups.reduce((sum, group) => sum + (group.shipping?.cents ?? 0), 0);
  // Do not show or charge a processing estimate until the address has produced
  // a complete shipping quote. This keeps the pre-address total provisional.
  const processingFeeCents = groups.every((group) => group.shipping) ? processingFeeFor(subtotalCents + shippingCents + taxCents, country) : 0;
  return {
    lines: planned.lines,
    groups,
    subtotalCents,
    shippingCents,
    taxCents,
    processingFeeCents,
    totalCents: subtotalCents + shippingCents + taxCents + processingFeeCents,
    country,
    issues,
    priceIncreases: planned.priceIncreases,
    hasPreorder: planned.hasPreorder,
    dutiesApply: country !== "US",
  };
}

/** Short customer wording for when an item ships ("Ships in 4-6 weeks"), or null when it ships as normal. */
export function shipsLine(fulfillment: Fulfillment): string | null {
  const { type, shipDaysMin: min, shipDaysMax: max, note } = fulfillment;
  if (type !== "preorder" && type !== "made_to_order") return null;
  const label = type === "preorder" ? "Pre-order" : "Made to order";
  if (min && max) {
    const weeks = (n: number) => Math.round(n / 5);
    if (min >= 10 && weeks(min) >= 2) return `${label}: ships in ${weeks(min)}${weeks(max) !== weeks(min) ? `-${weeks(max)}` : ""} weeks`;
    return `${label}: ships in ${min}${max !== min ? `-${max}` : ""} business days`;
  }
  return note ? `${label}: ${note}` : `${label}: ships later`;
}
