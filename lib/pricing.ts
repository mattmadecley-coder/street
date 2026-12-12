/**
 * Resale markup. Brand prices are stored untouched (products.price,
 * product_variants.price); the price Street shows and charges is derived here
 * so the markup can change without a data migration and a brand sync can never
 * double-apply it.
 */
export const DEFAULT_MARKUP_PCT = 20;
const MAX_MARKUP_PCT = 200;

/** Markup percent from STREET_MARKUP_PCT (staging/prod env), default 20. Invalid values fall back to the default. */
export function markupPct(): number {
  const raw = process.env.STREET_MARKUP_PCT;
  if (raw === undefined || raw.trim() === "") return DEFAULT_MARKUP_PCT;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= MAX_MARKUP_PCT ? value : DEFAULT_MARKUP_PCT;
}

const toCents = (dollars: number) => Math.round(dollars * 100);

/** Brand price (dollars) -> Street price (dollars), rounded to the nearest cent. */
export function applyMarkup(brandPrice: number, pct: number = markupPct()): number {
  if (!Number.isFinite(brandPrice) || brandPrice <= 0) return 0;
  return Math.round(toCents(brandPrice) * (1 + pct / 100)) / 100;
}

/** Same as applyMarkup but keeps "no value" as undefined (compare-at prices). */
export function applyMarkupOptional(brandPrice: number | undefined | null, pct: number = markupPct()): number | undefined {
  return brandPrice === undefined || brandPrice === null ? undefined : applyMarkup(brandPrice, pct);
}

/**
 * Resolves the Street price the same way the database does (supabase/migrations/20261226_dropship_pricing.sql):
 * a per-item price wins, then the brand's markup, then the global markup. Used by tests and as the fallback
 * for rows read before the street_price columns exist.
 */
export function resolveStreetPrice(input: { brandPrice: number; override?: number | null; brandPct?: number | null; globalPct?: number }): number {
  if (input.override != null && Number.isFinite(input.override) && input.override > 0) return Math.round(input.override * 100) / 100;
  return applyMarkup(input.brandPrice, input.brandPct ?? input.globalPct ?? markupPct());
}

type PricedRow = {
  price?: string | number | null;
  compare_at_price?: string | number | null;
  street_price?: string | number | null;
  street_compare_at_price?: string | number | null;
};

const num = (value: string | number | null | undefined) => Number(value ?? 0);

/**
 * The price fields a mapper puts on a product or variant. Reads the stored Street price (set by the database from
 * the item price, brand markup or global markup); falls back to the global markup for rows that do not have it.
 * The brand's own prices ride along (brandPrice) for purchasing and margin and are never shown to shoppers.
 */
export function streetPrices(row: PricedRow): { price: number; compareAtPrice: number | undefined; brandPrice: number; brandCompareAtPrice: number | undefined } {
  const brandPrice = num(row.price);
  const brandCompareAtPrice = row.compare_at_price == null ? undefined : num(row.compare_at_price);
  if (row.street_price != null) {
    return {
      price: num(row.street_price),
      compareAtPrice: row.street_compare_at_price == null ? undefined : num(row.street_compare_at_price),
      brandPrice,
      brandCompareAtPrice,
    };
  }
  const price = applyMarkup(brandPrice);
  const marked = applyMarkupOptional(brandCompareAtPrice);
  return { price, compareAtPrice: marked !== undefined && marked > price ? marked : undefined, brandPrice, brandCompareAtPrice };
}
