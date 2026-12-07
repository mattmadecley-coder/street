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
 * Translates a price bound the shopper typed (a Street price) into the brand-price bound to query the
 * database with, so filters over the stored brand price agree exactly with what applyMarkup displays.
 * "min": smallest brand price whose Street price is >= bound. "max": largest brand price whose Street price is <= bound.
 */
export function brandPriceBound(streetBound: number, kind: "min" | "max", pct: number = markupPct()): number {
  const multiplier = 1 + pct / 100;
  const estimate = Math.floor(toCents(streetBound) / multiplier);
  const street = (brandCents: number) => Math.round(brandCents * multiplier);
  const target = toCents(streetBound);
  let cents = estimate;
  if (kind === "min") {
    while (cents > 0 && street(cents - 1) >= target) cents -= 1;
    while (street(cents) < target) cents += 1;
  } else {
    while (street(cents + 1) <= target) cents += 1;
    while (cents > 0 && street(cents) > target) cents -= 1;
  }
  return cents / 100;
}
