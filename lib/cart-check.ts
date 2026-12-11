// Compares what a shopper saved in their cart with what the catalog says now.

export type CartCheckInput = { key: string; productId: string; variantId?: string; price: number };
export type LiveProduct = { id: string; price: number; stock_status: string; is_active: boolean; is_hidden: boolean };
export type LiveVariant = { product_id: string; external_id: string; price: number; available: boolean };
export type CartCheckStatus = "ok" | "price_changed" | "sold_out" | "unlisted";
export type CartCheckResult = { status: CartCheckStatus; livePrice: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
export const isVariantId = (value: unknown): value is string => typeof value === "string" && /^\d{1,20}$/.test(value);

/** Result per cart line key. A line whose product or variant is gone (or hidden) is "unlisted"; a sold-out variant is "sold_out". */
export function evaluateCartItems(items: CartCheckInput[], products: LiveProduct[], variants: LiveVariant[]): Record<string, CartCheckResult> {
  const productById = new Map(products.map((product) => [product.id, product]));
  const variantByKey = new Map(variants.map((variant) => [`${variant.product_id}:${variant.external_id}`, variant]));
  const out: Record<string, CartCheckResult> = {};
  for (const item of items) {
    const product = productById.get(item.productId);
    if (!product || !product.is_active || product.is_hidden) { out[item.key] = { status: "unlisted", livePrice: item.price }; continue; }
    const variant = item.variantId ? variantByKey.get(`${item.productId}:${item.variantId}`) : undefined;
    if (item.variantId && !variant) { out[item.key] = { status: "unlisted", livePrice: item.price }; continue; }
    const livePrice = Number(variant ? variant.price : product.price);
    const available = variant ? variant.available : product.stock_status === "in_stock";
    if (!Number.isFinite(livePrice)) { out[item.key] = { status: "unlisted", livePrice: item.price }; continue; }
    if (!available) { out[item.key] = { status: "sold_out", livePrice }; continue; }
    out[item.key] = { status: Math.abs(livePrice - item.price) >= 0.005 ? "price_changed" : "ok", livePrice };
  }
  return out;
}

/** One short line under a cart item, or null when nothing needs saying. */
export function cartCheckNote(savedPrice: number, result?: CartCheckResult): string | null {
  if (!result || result.status === "ok") return null;
  if (result.status === "price_changed") return `Price changed: now $${result.livePrice.toFixed(2)} (was $${savedPrice.toFixed(2)})`;
  if (result.status === "sold_out") return "Sold out right now. The brand may restock it.";
  return "No longer listed on Street. Check the brand's site.";
}

/** The price a line should count for in totals: the current price, and nothing for items that cannot be bought now. */
export function effectiveLinePrice(savedPrice: number, result?: CartCheckResult): number {
  if (!result) return savedPrice;
  if (result.status === "sold_out" || result.status === "unlisted") return 0;
  return result.livePrice;
}
