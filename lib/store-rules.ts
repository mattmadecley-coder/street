/**
 * What Street does not sell. Kept in one place so browsing, menus and product pages agree.
 * The product rows stay in the database; they are only kept out of the store.
 */

/** Gift cards and other stored-value items cannot be resold. */
export const NEVER_SOLD_CATEGORIES = ["Gift Cards"] as const;

/** Not streetwear. Kept out of the store so the catalog stays focused. */
export const OFF_BRAND_CATEGORIES = [
  "Furniture", "Cushions", "Glassware", "Incense", "Rugs", "Air Fresheners", "Mouthguards", "Automotive", "Towels", "Umbrellas", "Water Bottles", "Masks",
] as const;

const KEPT_OUT = new Set<string>([...NEVER_SOLD_CATEGORIES, ...OFF_BRAND_CATEGORIES]);

export function isKeptOutOfStore(category: string | null | undefined): boolean {
  return Boolean(category) && KEPT_OUT.has(String(category));
}

/** PostgREST filter that drops those categories but keeps items with no category yet. */
export function keptOutFilter(): string {
  const list = [...KEPT_OUT].map((name) => `"${name}"`).join(",");
  return `(street_category.is.null,street_category.not.in.(${list}))`;
}
