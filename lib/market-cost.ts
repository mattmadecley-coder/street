import type { ProductRecord, QuoteGroup } from "@/lib/checkout-quote";
import { convertMinorToUsd } from "@/lib/currency";

export type UnitCosts = Record<string, number>;
type Item = { variantId: string; quantity: number };
type CartItem = { variant_id: number | string; quantity: number; original_price?: number; price?: number; final_price?: number };

/** Shopify cart amounts are integer minor units. Never count a temporary discount as guaranteed savings. */
export function verifiedCosts(snapshot: { currency?: string; items?: CartItem[] }, requested: Item[]): UnitCosts | null {
  if (convertMinorToUsd(1, snapshot?.currency) == null || !Array.isArray(snapshot.items) || !requested.length || snapshot.items.length !== requested.length) return null;
  const costs: UnitCosts = {};
  for (const {variantId, quantity} of requested) {
    if (!/^\d+$/.test(variantId) || Object.hasOwn(costs, variantId)) return null;
    const row = snapshot.items.find(item => item && String(item.variant_id) === variantId);
    if (!row || row.quantity !== quantity) return null;
    const prices = [row.original_price, row.price, row.final_price].filter((value): value is number => value !== undefined);
    if ((row.original_price === undefined && row.price === undefined) ||
        prices.some(value => !Number.isSafeInteger(value) || value < 0)) return null;
    const sourceCost = Math.max(...prices);
    const cost = convertMinorToUsd(sourceCost, snapshot.currency);
    if (cost == null || cost <= 0 || !Number.isSafeInteger(cost * quantity)) return null;
    costs[variantId] = cost;
  }
  return costs;
}

/** Update only the per-request catalog copy. The second cart plan computes totals and shopper notices. */
export function applyVerifiedCosts(group: QuoteGroup, products: ProductRecord[], costs: UnitCosts, globalPct: number): boolean {
  const changes: Array<() => void> = [];
  for (const line of group.lines) {
    const product = products.find(p => p.id === line.productId && p.brand.slug === group.brandSlug);
    const variant = product?.variants.find(v => v.externalId === line.variantId);
    const cost = line.variantId && costs[line.variantId];
    if (!product || !variant || !cost || !Number.isSafeInteger(cost) || cost <= 0) return false;
    const pct = product.brand.markupPct ?? globalPct;
    if (!Number.isFinite(pct) || pct < 0 || pct > 200) return false;
    // Integer basis points keep half-cent ties consistent with the database.
    const numerator = cost * (10000 + Math.round(pct * 100));
    if (!Number.isSafeInteger(numerator)) return false;
    const sell = product.priceOverride == null ? Math.round(numerator / 10000) : Math.round(product.priceOverride * 100);
    if (!Number.isSafeInteger(sell) || sell < cost) return false;
    changes.push(() => { variant.price = cost / 100; variant.streetPrice = sell / 100; });
  }
  for (const apply of changes) apply();
  return true;
}
