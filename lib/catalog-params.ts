// Shop page filters in the address bar: reading them safely, building links
// from them, and describing the active ones as removable chips.
// Plain functions only, so server pages, client components and tests share them.

export type CatalogParams = {
  q?: string;
  brand?: string;
  // Street taxonomy filters: group -> category -> type -> detail.
  group?: string;
  category?: string;
  type?: string;
  detail?: string;
  color?: string;
  size?: string;
  availability?: string;
  /** "1" shows only items with a marked-down price. Not used together with a search. */
  sale?: string;
  min?: string;
  max?: string;
  sort?: string;
  page?: string;
};

const BRAND_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
export const MAX_BRAND_FILTERS = 12;

/** The brands picked in the brand filter (`brand=a,b`) as clean slugs with no repeats. */
export function brandSlugsOf(value?: string | null): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const part of value.split(",")) {
    const slug = part.trim();
    if (BRAND_SLUG.test(slug) && !out.includes(slug)) out.push(slug);
    if (out.length >= MAX_BRAND_FILTERS) break;
  }
  return out;
}

/** The `brand` address value for these slugs, or undefined for "all brands". */
export function brandParamOf(slugs: string[]): string | undefined {
  return slugs.length ? slugs.join(",") : undefined;
}

export const CATALOG_PARAM_KEYS = [
  "q", "brand", "group", "category", "type", "detail", "color", "size", "availability", "sale", "min", "max", "sort", "page",
] as const;

/** Keeps only the known keys, as short strings. Anything else is dropped. */
export function sanitizeCatalogParams(input: unknown): CatalogParams {
  const out: CatalogParams = {};
  if (!input || typeof input !== "object") return out;
  const source = input as Record<string, unknown>;
  for (const key of CATALOG_PARAM_KEYS) {
    const value = source[key];
    if (typeof value !== "string") continue;
    const trimmed = value.trim().slice(0, key === "brand" ? 400 : 120);
    if (trimmed) out[key] = trimmed;
  }
  return out;
}

/** /catalog link for these filters. Page 1 has no page number. */
export function catalogHref(params: CatalogParams, page = 1): string {
  const search = new URLSearchParams();
  for (const key of CATALOG_PARAM_KEYS) {
    const value = params[key];
    if (key !== "page" && value) search.set(key, value);
  }
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `/catalog?${query}` : "/catalog";
}

export type FilterChip = { key: string; label: string; href: string };

function priceLabel(min?: string, max?: string) {
  const low = min ? Number(min) : NaN;
  const high = max ? Number(max) : NaN;
  const hasLow = Number.isFinite(low) && low > 0;
  const hasHigh = Number.isFinite(high);
  if (hasLow && hasHigh) return `$${low} to $${high}`;
  if (hasHigh) return `Under $${high}`;
  if (hasLow) return `$${low} and up`;
  return null;
}

/**
 * The filters a shopper has switched on, each with a link that removes just that one.
 * Category levels show as one chip (the deepest one); removing it steps back a level.
 */
export function activeFilterChips(params: CatalogParams, brandName?: (slug: string) => string | undefined): FilterChip[] {
  const chips: FilterChip[] = [];
  const without = (...keys: Array<keyof CatalogParams>) => {
    const next: CatalogParams = { ...params };
    for (const key of keys) delete next[key];
    return catalogHref(next);
  };

  if (params.q) chips.push({ key: "q", label: `“${params.q}”`, href: without("q") });
  if (params.brand) {
    const slugs = brandSlugsOf(params.brand);
    if (!slugs.length) chips.push({ key: "brand", label: params.brand, href: without("brand") });
    for (const slug of slugs) {
      chips.push({
        key: slugs.length === 1 ? "brand" : `brand-${slug}`,
        label: brandName?.(slug) ?? slug,
        href: catalogHref({ ...params, brand: brandParamOf(slugs.filter((other) => other !== slug)) }),
      });
    }
  }

  if (params.detail) chips.push({ key: "detail", label: params.detail, href: without("detail") });
  else if (params.type) chips.push({ key: "type", label: params.type, href: without("type", "detail") });
  else if (params.category) chips.push({ key: "category", label: params.category, href: without("category", "type", "detail") });
  else if (params.group) chips.push({ key: "group", label: params.group, href: without("group", "category", "type", "detail", "size") });

  if (params.color) chips.push({ key: "color", label: params.color[0].toUpperCase() + params.color.slice(1), href: without("color") });
  if (params.size) chips.push({ key: "size", label: `Size ${params.size}`, href: without("size") });
  const price = priceLabel(params.min, params.max);
  if (price) chips.push({ key: "price", label: price, href: without("min", "max") });
  if (params.availability === "all") chips.push({ key: "availability", label: "Sold out included", href: without("availability") });
  if (params.sale === "1" && !params.q) chips.push({ key: "sale", label: "On sale", href: without("sale") });
  return chips;
}

/** True when anything besides sort and page is narrowing the results. */
export function hasActiveFilters(params: CatalogParams): boolean {
  return Boolean(params.q || params.brand || params.group || params.category || params.type || params.detail || params.color || params.size || params.min || params.max || params.availability === "all" || (params.sale === "1" && !params.q));
}
