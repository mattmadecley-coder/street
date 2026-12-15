import { cache } from "react";
import { getCatalogPage, type CatalogPageFilters } from "@/lib/catalog-page";
import { hasSupabaseCatalog, supabaseRest, supabaseRestAll } from "@/lib/supabase-rest";

/**
 * Automatically generated, indexable catalog landing pages. The source of
 * truth is inventory, not a hand-maintained list: a page only exists when the
 * catalog has enough live products and brand breadth to make it useful.
 */
export type SeoLandingPage = {
  slug: string;
  title: string;
  description: string;
  filters: CatalogPageFilters;
  productCount: number;
  brandCount: number;
};

export const SEO_LANDING_MIN_PRODUCTS = 8;
export const SEO_LANDING_MIN_BRANDS = 2;
export const SEO_LANDING_MAX_PAGES = 300;

const COLORS = ["black", "gray", "blue", "navy", "white", "green", "brown", "cream", "red", "pink", "purple", "yellow"] as const;
const STYLES = ["baggy", "graphic", "oversized", "cargo", "vintage", "distressed", "washed", "denim", "logo", "camo", "striped", "leather", "carpenter", "wide-leg", "relaxed"] as const;
const TYPE_LABELS: Record<string, string> = {
  "t-shirts": "tees", "t-shirt": "tees", tees: "tees", tshirts: "tees", tshirt: "tees",
  jeans: "jeans", jean: "jeans", sneakers: "sneakers", sneaker: "sneakers",
  sweatpants: "sweatpants", sweatpant: "sweatpants", joggers: "joggers", jogger: "joggers",
  hoodies: "hoodies", hoodie: "hoodies", crewnecks: "crewnecks", crewneck: "crewnecks",
  "cargo-pants": "cargo pants", "cargo pants": "cargo pants", pants: "pants", trousers: "trousers",
  shirts: "shirts", shirt: "shirts", jackets: "jackets", jacket: "jackets", boots: "boots", boot: "boots",
};

type CandidateRow = {
  id: string;
  colors: string[] | null;
  tags: string[] | null;
  street_category: string | null;
  street_type: string | null;
  category: string | null;
  brands: { slug: string; name: string } | null;
};

type Candidate = { color?: string; style?: string; type: string; products: Set<string>; brands: Set<string> };

function slugify(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function normalize(value: string) {
  return value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function typeLabel(row: CandidateRow) {
  const raw = row.street_type || row.street_category || row.category || "";
  const key = normalize(raw);
  return TYPE_LABELS[key] ?? (key.length >= 4 && key.length <= 32 ? raw.toLowerCase().trim() : null);
}

function hasFacet(values: string[] | null, wanted: string) {
  return (values ?? []).some((value) => normalize(value) === wanted || normalize(value).replace(/s$/, "") === wanted.replace(/s$/, ""));
}

async function loadCandidateRows() {
  if (!hasSupabaseCatalog()) return [] as CandidateRow[];
  try {
    return await supabaseRestAll<CandidateRow[]>(
      "products?select=id,colors,tags,street_category,street_type,category,brands!inner(slug,name)&is_active=eq.true&is_hidden=eq.false&stock_status=eq.in_stock",
      500,
      15000,
    );
  } catch (error) {
    console.error("Street SEO landing candidate read failed", error);
    return [];
  }
}

async function existingCollectionSlugs() {
  if (!hasSupabaseCatalog()) return new Set<string>();
  try {
    const rows = await supabaseRest<Array<{ slug: string }>>("collections?select=slug");
    return new Set(rows.map((row) => row.slug));
  } catch {
    return new Set<string>();
  }
}

export const getSeoLandingPages = cache(async (): Promise<SeoLandingPage[]> => {
  const [rows, reservedSlugs] = await Promise.all([loadCandidateRows(), existingCollectionSlugs()]);
  const candidates = new Map<string, Candidate>();

  for (const row of rows) {
    const type = typeLabel(row);
    if (!type) continue;
    const colors = COLORS.filter((color) => hasFacet(row.colors, color));
    const styles = STYLES.filter((style) => hasFacet(row.tags, style));
    const combinations: Array<{ color?: string; style?: string }> = [
      ...colors.map((color) => ({ color })),
      ...styles.map((style) => ({ style })),
      ...colors.flatMap((color) => styles.map((style) => ({ color, style }))),
    ];
    for (const combination of combinations) {
      const key = [combination.color ?? "", combination.style ?? "", normalize(type)].join("|");
      const candidate = candidates.get(key) ?? { ...combination, type, products: new Set<string>(), brands: new Set<string>() };
      candidate.products.add(row.id);
      if (row.brands?.slug) candidate.brands.add(row.brands.slug);
      candidates.set(key, candidate);
    }
  }

  return [...candidates.values()]
    .filter((candidate) => candidate.products.size >= SEO_LANDING_MIN_PRODUCTS && candidate.brands.size >= SEO_LANDING_MIN_BRANDS)
    .map((candidate) => {
      const parts = [candidate.color, candidate.style, candidate.type].filter(Boolean) as string[];
      const phrase = parts.join(" ");
      const slug = slugify(phrase);
      return {
        slug,
        title: phrase.replace(/\b\w/g, (letter) => letter.toUpperCase()),
        description: `Shop ${phrase} from independent streetwear brands on Street. Browse ${candidate.products.size} in-stock pieces from ${candidate.brands.size} brands.`,
        filters: { color: candidate.color, tags: candidate.style ? [candidate.style] : undefined, q: undefined, category: undefined, type: undefined, availability: "in_stock", sort: "best-sellers" },
        productCount: candidate.products.size,
        brandCount: candidate.brands.size,
      } satisfies SeoLandingPage;
    })
    .filter((page) => page.slug && !reservedSlugs.has(page.slug))
    .sort((a, b) => b.productCount - a.productCount || a.slug.localeCompare(b.slug))
    .slice(0, SEO_LANDING_MAX_PAGES);
});

export const getSeoLandingPage = cache(async (slug: string) => (await getSeoLandingPages()).find((page) => page.slug === slug) ?? null);

export async function getSeoLandingProducts(page: SeoLandingPage) {
  return getCatalogPage({ ...page.filters, page: 1 });
}


