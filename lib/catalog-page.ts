import { streetPrices } from "@/lib/pricing";
import { keptOutFilter } from "@/lib/store-rules";
import { brandSlugsOf } from "@/lib/catalog-params";
import { extractFulfillment, manualFulfillment } from "@/lib/fulfillment";
import type { StreetProduct } from "@/lib/catalog";
import {
  balanceProductsByBrand,
  balanceProductsForRelevance,
  balanceRankedEntriesForRelevance,
  buildSearchTsQuery,
  correctSearchQuery,
  filterProductsForSearch,
  rankProductsForSearch,
  type RankedSearchEntry,
  type SearchBrand,
} from "@/lib/catalog-ranking";
import { hasSupabaseCatalog, supabaseRest, supabaseRestAll, supabaseRestPage } from "@/lib/supabase-rest";

export { balanceProductsByBrand, balanceProductsForRelevance, filterProductsForSearch, rankProductsForSearch } from "@/lib/catalog-ranking";

type BrandRow = { slug: string; name: string; ship_flat_rate_cents?: number | null; ship_countries?: string[] | null; resale_enabled?: boolean | null } | null;
type ImageRow = { source_url: string; sort_order: number };
type VariantRow = { external_id: string; title?: string | null; price?: string | number; compare_at_price?: string | number | null; street_price?: string | number | null; street_compare_at_price?: string | number | null; available?: boolean; option1?: string | null; option2?: string | null; option3?: string | null; image_url?: string | null };
type ProductRow = {
  id: string;
  handle: string;
  title: string;
  description: string;
  source_url: string;
  price: string | number;
  compare_at_price: string | number | null;
  street_price?: string | number | null;
  street_compare_at_price?: string | number | null;
  stock_status: "in_stock" | "sold_out";
  is_preorder: boolean;
  ship_manual_override?: boolean | null;
  fulfillment_type?: string | null;
  ship_days_min?: number | null;
  ship_days_max?: number | null;
  ship_note?: string | null;
  category: string;
  tags: string[];
  colors: string[];
  sizes: string[];
  primary_image_url: string | null;
  last_synced_at: string;
  created_at: string;
  updated_at: string;
  brands: BrandRow;
  product_images: ImageRow[] | null;
  product_variants: VariantRow[] | null;
  street_group: string | null;
  street_category: string | null;
  street_type: string | null;
  street_detail: string | null;
};

type CandidateRow = {
  id: string;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  tags?: string[] | null;
  colors?: string[] | null;
  street_group?: string | null;
  street_category?: string | null;
  street_type?: string | null;
  street_detail?: string | null;
  brands: BrandRow;
};

type CatalogCandidate = {
  id: string;
  brandSlug: string;
  brandName: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  colors: string[];
  streetGroup?: string;
  streetCategory?: string;
  streetType?: string;
  streetDetail?: string;
};

type PopularityRow = { product_id: string; popularity_score: string | number };

export type CatalogSort = "relevance" | "best-sellers" | "newest" | "price-low" | "price-high";

export type CatalogPageFilters = {
  page?: number;
  q?: string;
  brand?: string;
  group?: string;
  category?: string;
  type?: string;
  detail?: string;
  color?: string;
  size?: string;
  availability?: string;
  /** Only items with a marked-down price. Ignored when searching (the search function has no such filter). */
  sale?: boolean;
  min?: number;
  max?: number;
  sort?: string;
};

export type CatalogPage = { correctedQuery?: string; products: StreetProduct[]; total: number; page: number; pageSize: number };

export const CATALOG_PAGE_SIZE = 50;

// Search, best-sellers, and the default relevance browse (brand-interleaved)
// all need to look at every matching row to rank or interleave them before
// slicing a page off the top -- including the unfiltered Shop All page,
// which scans the whole active catalog. Cap how many rows that ever pulls
// into memory at once, comfortably above the current catalog size (~6,400
// active products as of Sept 2026) with headroom for growth, rather than
// silently dropping the tail of the catalog from ever appearing. Each
// underlying page fetch is cache-tagged (CATALOG_CACHE_TAG) and only
// re-hit after a catalog sync, so raising this doesn't add live per-request
// cost.
const CANDIDATE_SCAN_CAP = 15000;
// Only reached when the indexed search_products_ranked RPC has already
// failed (see searchProductsRanked's catch) -- a safety net, not a normal
// path. It was pulling up to CANDIDATE_SCAN_CAP rows with a heavy field set
// (title/description/tags/etc, not just an id) on every fallback, which
// meant a single Supabase hiccup could turn one search into a multi-MB
// response -- and did, during testing: this is what actually burned through
// the Supabase free tier's 5GB/month egress allowance in one day. Keeping
// this narrow makes the fallback a cheap "still return something" path
// instead of a second expensive query that compounds whatever caused the
// RPC to fail in the first place.
const FALLBACK_SEARCH_SCAN_CAP = 1500;

export function normalizeCatalogSort(value?: string): CatalogSort {
  if (value === "best-sellers" || value === "newest" || value === "price-low" || value === "price-high") return value;
  return "relevance";
}

const number = (value: string | number | null | undefined) => Number(value ?? 0);

function toVariantSummary(row: VariantRow) {
  return { externalId: row.external_id, title: row.title ?? "", ...streetPrices(row), available: Boolean(row.available), option1: row.option1 ?? undefined, option2: row.option2 ?? undefined, option3: row.option3 ?? undefined, imageUrl: row.image_url ?? undefined };
}

function toStreetProduct(row: ProductRow): StreetProduct {
  const images = [...(row.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((image) => image.source_url);
  const variants = row.product_variants ?? [];
  return {
    id: row.id,
    slug: `${row.brands?.slug ?? "brand"}--${row.handle}`,
    handle: row.handle,
    brandSlug: row.brands?.slug ?? "brand",
    brandName: row.brands?.name ?? "Unknown brand",
    brandShipping: row.brands?.ship_flat_rate_cents == null ? undefined : { cents: row.brands.ship_flat_rate_cents, countries: row.brands.ship_countries ?? null },
    resaleEnabled: row.brands?.resale_enabled !== false,
    title: row.title,
    description: row.description,
    sourceUrl: row.source_url,
    ...streetPrices(row),
    stockStatus: row.stock_status,
    isPreorder: row.is_preorder,
    primaryImage: row.primary_image_url ?? images[0] ?? "",
    images: images.length ? images : row.primary_image_url ? [row.primary_image_url] : [],
    colors: row.colors ?? [],
    sizes: row.sizes ?? [],
    category: row.category,
    tags: row.tags ?? [],
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    streetGroup: row.street_group ?? undefined,
    streetCategory: row.street_category ?? undefined,
    streetType: row.street_type ?? undefined,
    streetDetail: row.street_detail ?? undefined,
    variantCount: variants.length,
    variants: variants.map(toVariantSummary),
    fulfillment: manualFulfillment(row) ?? extractFulfillment({ title: row.title, tags: row.tags ?? [], description: row.description, variantAvailability: variants.map((variant) => Boolean(variant.available)) }),
  };
}

function toCatalogCandidate(row: CandidateRow): CatalogCandidate {
  return {
    id: row.id,
    brandSlug: row.brands?.slug ?? "brand",
    brandName: row.brands?.name ?? "Unknown brand",
    title: row.title ?? "",
    description: row.description ?? "",
    category: row.category ?? "",
    tags: row.tags ?? [],
    colors: row.colors ?? [],
    streetGroup: row.street_group ?? undefined,
    streetCategory: row.street_category ?? undefined,
    streetType: row.street_type ?? undefined,
    streetDetail: row.street_detail ?? undefined,
  };
}

function arrayContains(value: string) {
  return `cs.{${value.replace(/[\\"]/g, "\\$&")}}`;
}

const LISTING_SELECT = [
  "id", "handle", "title", "description", "source_url", "price", "compare_at_price", "street_price", "street_compare_at_price", "stock_status", "is_preorder", "category", "tags", "colors", "sizes", "primary_image_url", "last_synced_at", "created_at", "updated_at", "street_group", "street_category", "street_type", "street_detail", "brands!inner(slug,name)", "product_images(source_url,sort_order)", "product_variants(external_id)",
].join(",");
const BALANCE_SELECT = "id,brands!inner(slug,name)";
const SEARCH_SELECT = "id,title,description,category,tags,colors,street_group,street_category,street_type,street_detail,brands!inner(slug,name)";

function productPath(filters: CatalogPageFilters, select = LISTING_SELECT) {
  const params = new URLSearchParams();
  const sort = normalizeCatalogSort(filters.sort);
  params.set("select", select);
  params.set("is_active", "eq.true");
  params.set("is_hidden", "eq.false");
  // Items with no photo or no price are not sold: a shopper cannot judge them and the price would be wrong.
  params.append("primary_image_url", "not.is.null");
  params.append("primary_image_url", "neq.");
  params.set("street_price", "gt.0");
  params.set("or", keptOutFilter());
  params.set("order", sort === "price-low" ? "street_price.asc,id.asc" : sort === "price-high" ? "street_price.desc,id.desc" : "updated_at.desc,id.desc");

  // Brands switched off for sale never show in the shop grid, shelves or search.
  params.set("brands.resale_enabled", "eq.true");
  if (filters.brand) {
    const slugs = brandSlugsOf(filters.brand);
    // Several brands: any of them. A value with no usable brand matches nothing.
    params.set("brands.slug", slugs.length > 1 ? `in.(${slugs.join(",")})` : `eq.${slugs[0] ?? "-"}`);
  }
  if (filters.group) params.set("street_group", `eq.${filters.group}`);
  if (filters.category) params.set("street_category", `eq.${filters.category}`);
  if (filters.type) params.set("street_type", `eq.${filters.type}`);
  if (filters.detail) params.set("street_detail", `eq.${filters.detail}`);
  if (filters.color) params.set("colors", arrayContains(filters.color));
  if (filters.size) params.set("sizes", arrayContains(filters.size));
  if (filters.availability !== "all") params.set("stock_status", "eq.in_stock");
  // The stored sale price is only filled in when it is higher than the current price, so "has one" means "on sale".
  if (filters.sale) params.set("street_compare_at_price", "not.is.null");
  if (typeof filters.min === "number" && Number.isFinite(filters.min) && filters.min > 0) params.append("street_price", `gte.${filters.min}`);
  if (typeof filters.max === "number" && Number.isFinite(filters.max) && filters.max > 0) params.append("street_price", `lte.${filters.max}`);

  return `products?${params.toString()}`;
}

function selectedProductsPath(ids: string[]) {
  const params = new URLSearchParams();
  params.set("select", LISTING_SELECT);
  params.set("is_active", "eq.true");
  params.set("is_hidden", "eq.false");
  params.append("primary_image_url", "not.is.null");
  params.append("primary_image_url", "neq.");
  params.set("street_price", "gt.0");
  params.set("or", keptOutFilter());
  params.set("brands.resale_enabled", "eq.true");
  params.set("id", `in.(${ids.join(",")})`);
  return `products?${params.toString()}`;
}

/**
 * Indexed full-text search via the search_products_ranked Postgres function
 * (see the products_search_vector migration): does the matching AND the
 * ranking inside the database against a GIN index, instead of pulling every
 * candidate row into Node and string-matching it there. Falls back to null
 * on any failure so the caller can use the slower in-memory path -- this
 * keeps search itself the fast path without ever hard-depending on it.
 */
/** The search function takes one brand, so several picked brands are searched one by one and merged by rank. */
async function searchProductsRanked(tsQuery: string, filters: CatalogPageFilters): Promise<RankedSearchEntry[] | null> {
  const slugs = brandSlugsOf(filters.brand);
  if (slugs.length < 2) return searchProductsRankedForBrand(tsQuery, filters, slugs[0] ?? (filters.brand ? "-" : undefined));
  const parts = await Promise.all(slugs.map((slug) => searchProductsRankedForBrand(tsQuery, filters, slug)));
  if (parts.some((part) => part === null)) return null;
  const seen = new Set<string>();
  const merged: RankedSearchEntry[] = [];
  for (const entry of (parts as RankedSearchEntry[][]).flat().sort((a, b) => b.rank - a.rank)) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged.slice(0, CANDIDATE_SCAN_CAP);
}

async function searchProductsRankedForBrand(tsQuery: string, filters: CatalogPageFilters, brand: string | undefined): Promise<RankedSearchEntry[] | null> {
  try {
    const rows = await supabaseRest<Array<{ id: string; brand_slug: string | null; rank: number }>>("rpc/search_products_ranked", {
      method: "POST",
      body: {
        p_tsquery: tsQuery,
        p_brand: brand ?? null,
        p_group: filters.group ?? null,
        p_category: filters.category ?? null,
        p_type: filters.type ?? null,
        p_detail: filters.detail ?? null,
        p_color: filters.color ?? null,
        p_size: filters.size ?? null,
        p_in_stock_only: filters.availability !== "all",
        p_min: typeof filters.min === "number" && Number.isFinite(filters.min) && filters.min > 0 ? filters.min : null,
        p_max: typeof filters.max === "number" && Number.isFinite(filters.max) && filters.max > 0 ? filters.max : null,
        p_limit: CANDIDATE_SCAN_CAP,
      },
    });
    return rows.map((row) => ({ id: row.id, brandSlug: row.brand_slug ?? "", rank: Number(row.rank) }));
  } catch (error) {
    console.error("Street ranked search RPC failed, falling back to in-memory search", error);
    return null;
  }
}

// Brand names/slugs feed search's brand matching ("revice" -> Revicedenim).
// The list is tiny and changes rarely, so memoize it per server instance for
// a few minutes on top of the fetch cache. Any failure just disables brand
// matching for that request -- search itself must never depend on it.
const SEARCH_BRANDS_TTL_MS = 10 * 60 * 1000;
let searchBrandsCache: { at: number; brands: SearchBrand[] } | null = null;

async function getSearchBrands(): Promise<SearchBrand[]> {
  if (searchBrandsCache && Date.now() - searchBrandsCache.at < SEARCH_BRANDS_TTL_MS) return searchBrandsCache.brands;
  try {
    const rows = await supabaseRest<Array<{ slug: string; name: string }>>("brands?select=slug,name&is_active=eq.true&resale_enabled=eq.true&limit=1000");
    const brands = rows.filter((row) => row.slug && row.name).map((row) => ({ slug: row.slug, name: row.name }));
    searchBrandsCache = { at: Date.now(), brands };
    return brands;
  } catch (error) {
    console.error("Street search brand list read failed; searching without brand matching", error);
    return searchBrandsCache?.brands ?? [];
  }
}

async function getProductPopularityScores() {
  try {
    const rows = await supabaseRestAll<PopularityRow[]>("catalog_product_popularity?select=product_id,popularity_score&order=product_id.asc");
    return new Map(rows.map((row) => [row.product_id, number(row.popularity_score)]));
  } catch (error) {
    console.error("Street product popularity read failed", error);
    return new Map<string, number>();
  }
}

async function hydrateCandidatePage(candidates: Array<{ id: string }>, requestedPage: number): Promise<CatalogPage> {
  const total = candidates.length;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE)));
  const from = (page - 1) * CATALOG_PAGE_SIZE;
  const pageIds = candidates.slice(from, from + CATALOG_PAGE_SIZE).map((candidate) => candidate.id);
  if (!pageIds.length) return { products: [], total, page, pageSize: CATALOG_PAGE_SIZE };

  const rows = await supabaseRest<ProductRow[]>(selectedProductsPath(pageIds));
  const byId = new Map(rows.map((row) => [row.id, toStreetProduct(row)]));
  return { products: pageIds.flatMap((id) => byId.get(id) ? [byId.get(id)!] : []), total, page, pageSize: CATALOG_PAGE_SIZE };
}

function sortByPopularity<T extends { id: string }>(products: T[], scores: Map<string, number>) {
  const baseIndex = new Map(products.map((product, index) => [product.id, index]));
  return [...products].sort((a, b) => {
    const scoreDifference = (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0);
    if (scoreDifference) return scoreDifference;
    const indexDifference = (baseIndex.get(a.id) ?? 0) - (baseIndex.get(b.id) ?? 0);
    return indexDifference || a.id.localeCompare(b.id);
  });
}

export async function getCatalogPage(filters: CatalogPageFilters): Promise<CatalogPage | null> {
  if (!hasSupabaseCatalog()) return null;
  const requestedPage = Math.max(1, Math.floor(filters.page ?? 1));
  const query = filters.q?.trim();
  const sort = normalizeCatalogSort(filters.sort);

  try {
    // A text search (relevance ranking + brand balancing across matches), an
    // explicit best-sellers sort (popularity ranking), or the default
    // relevance browse (brand-interleaved, so Shop All and category pages
    // aren't dominated by whichever brand most recently synced a big batch
    // of products) all need the whole filtered result set in memory to rank
    // or interleave. Only an explicit Newest/price sort -- which keeps the
    // database's own ordering and needs no reranking -- stays a single
    // paginated database query in the branch below.
    // Text search on the default relevance sort or an explicit best-sellers
    // sort goes through the indexed search_products_ranked RPC first -- it
    // does the matching AND the ranking inside Postgres against a GIN index
    // (single-digit milliseconds) instead of pulling thousands of candidate
    // rows into Node to string-match, which was the dominant cause of slow
    // search response times. Falls back to the in-memory path below on any
    // failure, and for query-less browsing / explicit Newest / price sorts,
    // which the RPC doesn't cover.
    if (query && (sort === "relevance" || sort === "best-sellers")) {
      const searchBrands = await getSearchBrands();
      const tsQuery = buildSearchTsQuery(query, searchBrands);
      if (tsQuery) {
        // Running on Cloudflare Workers, every Supabase round trip pays real
        // cross-country latency (the Worker executes near the visitor, the
        // database sits in us-west-2). The ranked search and the popularity
        // scores don't depend on each other, so fire them together instead
        // of paying that round trip twice in a row for a best-sellers sort.
        const [firstRanked, scores] = await Promise.all([
          searchProductsRanked(tsQuery, filters),
          sort === "best-sellers" ? getProductPopularityScores() : Promise.resolve(null),
        ]);
        let ranked = firstRanked;
        let correctedQuery: string | undefined;
        // Nothing matched: retry once with obvious typos fixed ("hoddie" ->
        // "hoodie"). Only runs on an empty result, so normal searches pay nothing.
        // Also runs when the result is thin (< 24) and a word looks misspelled
        // ("black hoddie"); the corrected results are used only if there are more.
        if (ranked && ranked.length < 24) {
          const corrected = correctSearchQuery(query, searchBrands);
          const correctedTsQuery = corrected ? buildSearchTsQuery(corrected, searchBrands) : null;
          if (correctedTsQuery && correctedTsQuery !== tsQuery) {
            const retry = await searchProductsRanked(correctedTsQuery, filters);
            if (corrected && retry && retry.length > ranked.length) {
              ranked = retry;
              correctedQuery = corrected;
            }
          }
        }
        if (ranked) {
          if (sort === "best-sellers" && scores) {
            const sorted = [...ranked].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || b.rank - a.rank);
            return { ...await hydrateCandidatePage(sorted, requestedPage), correctedQuery };
          }
          return { ...await hydrateCandidatePage(balanceRankedEntriesForRelevance(ranked), requestedPage), correctedQuery };
        }
      }
    }

    if (query || sort === "best-sellers" || sort === "relevance") {
      const select = query ? SEARCH_SELECT : BALANCE_SELECT;
      const scanCap = query ? FALLBACK_SEARCH_SCAN_CAP : CANDIDATE_SCAN_CAP;
      const rows = await supabaseRestAll<CandidateRow[]>(productPath({ ...filters, q: undefined, sort }, select), 500, scanCap);
      const candidates = rows.map(toCatalogCandidate);

      if (sort === "relevance") {
        return hydrateCandidatePage(query ? balanceProductsForRelevance(candidates, query) : balanceProductsByBrand(candidates), requestedPage);
      }

      const matchingProducts = query ? filterProductsForSearch(candidates, query) : candidates;
      if (sort === "best-sellers") {
        return hydrateCandidatePage(sortByPopularity(matchingProducts, await getProductPopularityScores()), requestedPage);
      }

      // Explicit Newest/price sorts keep productPath's database ordering. Search
      // only removes nonmatches; it does not reorder the requested sort.
      return hydrateCandidatePage(matchingProducts, requestedPage);
    }

    let page = requestedPage;
    let from = (page - 1) * CATALOG_PAGE_SIZE;
    let result = await supabaseRestPage<ProductRow>(productPath({ ...filters, sort }), { from, to: from + CATALOG_PAGE_SIZE - 1 });
    const lastPage = Math.max(1, Math.ceil(result.total / CATALOG_PAGE_SIZE));
    if (result.total > 0 && page > lastPage) {
      page = lastPage;
      from = (page - 1) * CATALOG_PAGE_SIZE;
      result = await supabaseRestPage<ProductRow>(productPath({ ...filters, sort }), { from, to: from + CATALOG_PAGE_SIZE - 1 });
    }
    return { products: result.data.map(toStreetProduct), total: result.total, page, pageSize: CATALOG_PAGE_SIZE };
  } catch (error) {
    console.error("Street paged catalog read failed", error);
    return null;
  }
}

export async function getAllCatalogProducts(filters: Omit<CatalogPageFilters, "page">): Promise<{ products: StreetProduct[]; total: number } | null> {
  const first = await getCatalogPage({ ...filters, page: 1 });
  if (!first) return null;
  const products = [...first.products];
  let page = 2;
  while (products.length < first.total) {
    const next = await getCatalogPage({ ...filters, page });
    if (!next || !next.products.length) break;
    products.push(...next.products);
    page += 1;
  }
  return { products, total: first.total };
}

export async function getDiverseProductShelf(
  filters: Omit<CatalogPageFilters, "page">,
  { limit = 10, perBrandCap = 2, poolPages = 4 }: { limit?: number; perBrandCap?: number; poolPages?: number } = {}
): Promise<StreetProduct[]> {
  const pool: StreetProduct[] = [];
  for (let page = 1; page <= poolPages; page += 1) {
    const result = await getCatalogPage({ ...filters, page });
    if (!result || !result.products.length) break;
    pool.push(...result.products);
    if (pool.length >= result.total) break;
  }

  const perBrandCount = new Map<string, number>();
  const picked: StreetProduct[] = [];
  for (const product of pool) {
    const count = perBrandCount.get(product.brandSlug) ?? 0;
    if (count >= perBrandCap) continue;
    perBrandCount.set(product.brandSlug, count + 1);
    picked.push(product);
    if (picked.length >= limit) break;
  }
  if (picked.length < limit) {
    const pickedIds = new Set(picked.map((product) => product.id));
    for (const product of pool) {
      if (picked.length >= limit) break;
      if (pickedIds.has(product.id)) continue;
      picked.push(product);
    }
  }
  return picked;
}

export async function getStoredProduct(slug: string): Promise<StreetProduct | null> {
  if (!hasSupabaseCatalog()) return null;
  const separator = slug.indexOf("--");
  if (separator === -1) return null;
  const brandSlug = slug.slice(0, separator);
  const handle = slug.slice(separator + 2);
  if (!brandSlug || !handle) return null;

  const params = new URLSearchParams();
  params.set("select", "*,brands!inner(slug,name,resale_enabled,ship_flat_rate_cents,ship_countries),product_images(source_url,sort_order),product_variants(*)");
  params.set("brands.slug", `eq.${brandSlug}`);
  params.set("handle", `eq.${handle}`);
  params.set("is_active", "eq.true");
  params.set("is_hidden", "eq.false");
  params.set("limit", "1");

  try {
    const rows = await supabaseRest<ProductRow[]>(`products?${params.toString()}`);
    const row = rows[0];
    return row ? toStreetProduct(row) : null;
  } catch (error) {
    console.error("Street single-product lookup failed", error);
    return null;
  }
}
