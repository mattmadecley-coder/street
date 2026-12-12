import { applyMarkup, markupPct } from "@/lib/pricing";
import { extractFulfillment, type FulfillmentType } from "@/lib/fulfillment";
import type { ShippingQuote } from "@/lib/shipping-quote";

/** What the shopper's cart sends. Prices are never taken from the client; only identifiers and quantities. */
export type CartInput = { brandSlug: string; variantId: string; quantity: number };

/** One variant as read from the database (brand prices, in dollars). */
export type VariantRecord = {
  external_id: string;
  title: string | null;
  price: string | number;
  available: boolean;
  products: {
    id: string; handle: string; title: string; description: string; tags: string[] | null; source_url: string;
    brands: { slug: string; name: string; store_url: string };
  };
};

export type PlanLine = {
  brandSlug: string; productId: string; variantExternalId: string; title: string; variantLabel: string; quantity: number;
  brandPriceCents: number; streetPriceCents: number; sourceUrl: string; fulfillmentType: FulfillmentType; shipNote: string | null;
};
export type PlanBrand = {
  brandSlug: string; brandName: string; storeUrl: string; lines: PlanLine[];
  streetSubtotalCents: number; brandSubtotalCents: number;
  shipping: { name: string; code: string; priceCents: number; transitDaysMin: number | null; transitDaysMax: number | null; source: "brand_rates" | "fallback" };
};
export type CheckoutPlan = { brands: PlanBrand[]; subtotalCents: number; shippingCents: number; markupPct: number; hasPreorder: boolean };

export type PlanError = { code: "empty_cart" | "bad_quantity" | "variant_not_found" | "sold_out" | "shipping_unavailable" | "preorder_not_acknowledged"; message: string; brandSlug?: string; variantId?: string };

const cents = (dollars: number | string) => Math.round(Number(dollars) * 100);
export const MAX_QUANTITY = 20;

export function buildCheckoutPlan(
  cart: CartInput[],
  records: VariantRecord[],
  quotes: Record<string, ShippingQuote>,
  options: { acknowledgedPreorder: boolean; pct?: number },
): { ok: true; plan: CheckoutPlan } | { ok: false; errors: PlanError[] } {
  const pct = options.pct ?? markupPct();
  const errors: PlanError[] = [];
  if (!cart.length) return { ok: false, errors: [{ code: "empty_cart", message: "Your bag is empty." }] };

  const index = new Map(records.map((record) => [`${record.products.brands.slug}:${record.external_id}`, record]));
  const byBrand = new Map<string, PlanBrand>();
  let hasPreorder = false;

  for (const item of cart) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      errors.push({ code: "bad_quantity", message: `Quantity must be between 1 and ${MAX_QUANTITY}.`, brandSlug: item.brandSlug, variantId: item.variantId });
      continue;
    }
    const record = index.get(`${item.brandSlug}:${item.variantId}`);
    if (!record) { errors.push({ code: "variant_not_found", message: "An item in your bag is no longer listed.", brandSlug: item.brandSlug, variantId: item.variantId }); continue; }
    if (!record.available) { errors.push({ code: "sold_out", message: `${record.products.title} is sold out.`, brandSlug: item.brandSlug, variantId: item.variantId }); continue; }

    const product = record.products;
    const fulfillment = extractFulfillment({ title: product.title, tags: product.tags ?? [], description: product.description, variantAvailability: [record.available] });
    if (fulfillment.type === "preorder" || fulfillment.type === "made_to_order") hasPreorder = true;
    const brandPriceCents = cents(record.price);
    const line: PlanLine = {
      brandSlug: item.brandSlug, productId: product.id, variantExternalId: record.external_id, title: product.title,
      variantLabel: record.title && record.title !== "Default Title" ? record.title : "", quantity: item.quantity,
      brandPriceCents, streetPriceCents: cents(applyMarkup(Number(record.price), pct)), sourceUrl: product.source_url,
      fulfillmentType: fulfillment.type, shipNote: fulfillment.note,
    };
    const brand = byBrand.get(item.brandSlug) ?? { brandSlug: item.brandSlug, brandName: product.brands.name, storeUrl: product.brands.store_url, lines: [], streetSubtotalCents: 0, brandSubtotalCents: 0, shipping: undefined as unknown as PlanBrand["shipping"] };
    brand.lines.push(line);
    brand.streetSubtotalCents += line.streetPriceCents * line.quantity;
    brand.brandSubtotalCents += line.brandPriceCents * line.quantity;
    byBrand.set(item.brandSlug, brand);
  }

  for (const brand of byBrand.values()) {
    const quote = quotes[brand.brandSlug];
    if (!quote || quote.status !== "ok" || !quote.options.length) {
      errors.push({ code: "shipping_unavailable", message: `We can't price shipping from ${brand.brandName} right now.`, brandSlug: brand.brandSlug });
      continue;
    }
    const cheapest = quote.options[0];
    brand.shipping = { name: cheapest.name, code: cheapest.code, priceCents: cheapest.priceCents, transitDaysMin: cheapest.transitDaysMin, transitDaysMax: cheapest.transitDaysMax, source: quote.source };
  }
  if (hasPreorder && !options.acknowledgedPreorder) errors.push({ code: "preorder_not_acknowledged", message: "Please confirm you understand pre-order and made-to-order items ship later." });
  if (errors.length) return { ok: false, errors };

  const brands = [...byBrand.values()];
  return { ok: true, plan: { brands, subtotalCents: brands.reduce((sum, b) => sum + b.streetSubtotalCents, 0), shippingCents: brands.reduce((sum, b) => sum + b.shipping.priceCents, 0), markupPct: pct, hasPreorder } };
}

/** Form fields for a Stripe Checkout Session: one line per item at the Street price, one shipping line per brand. */
export function buildSessionParams(plan: CheckoutPlan, input: { orderId: string; email: string; siteUrl: string; automaticTax: boolean }): Record<string, string> {
  const params: Record<string, string> = {
    mode: "payment",
    // Embedded on our own /checkout page (no redirect to stripe.com). Stripe requires return_url, and forbids cancel_url, in this mode.
    ui_mode: "embedded_page",
    customer_email: input.email,
    client_reference_id: input.orderId,
    "metadata[order_id]": input.orderId,
    "payment_intent_data[metadata][order_id]": input.orderId,
    return_url: `${input.siteUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    billing_address_collection: "auto",
  };
  if (input.automaticTax) params["automatic_tax[enabled]"] = "true";
  let i = 0;
  const add = (name: string, unitAmount: number, quantity: number) => {
    params[`line_items[${i}][price_data][currency]`] = "usd";
    params[`line_items[${i}][price_data][unit_amount]`] = String(unitAmount);
    params[`line_items[${i}][price_data][product_data][name]`] = name.slice(0, 250);
    params[`line_items[${i}][quantity]`] = String(quantity);
    i += 1;
  };
  for (const brand of plan.brands) {
    for (const line of brand.lines) add(`${brand.brandName} — ${line.title}${line.variantLabel ? ` (${line.variantLabel})` : ""}`, line.streetPriceCents, line.quantity);
    if (brand.shipping.priceCents > 0) add(`Shipping from ${brand.brandName} (${brand.shipping.name})`, brand.shipping.priceCents, 1);
  }
  return params;
}
