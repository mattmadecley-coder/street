import { streetPrices } from "@/lib/pricing";
import { STREET_BRANDS, type StreetBrand } from "@/lib/brands";
import { chunkIds, largeRemovalMessage, planRemovals } from "@/lib/catalog-sync-plan";
import { STREET_TAXONOMY, categoriesForGroup } from "@/lib/street-taxonomy";
import { fetchBrandMetadata, type BrandMetadata } from "@/lib/brand-metadata";
import { classifyProductSecondPass, classifyProductWithAI, type ProductClassification } from "@/lib/ai-product-classifier";
import { importBrandCatalog, type ImportedProduct } from "@/lib/source-import";
import { isJunkProduct } from "@/lib/junk-products";
import { isKeptOutOfStore } from "@/lib/store-rules";
import { inspectStorefront, type StorefrontHealth } from "@/lib/storefront-health";
import { hasSupabaseCatalog, supabaseRest, supabaseRestAll, supabaseRestPage } from "@/lib/supabase-rest";
import { cache } from "react";
import type { StreetProduct } from "@/lib/catalog";

type BrandRow = { id: string; slug: string; name: string; store_url: string; logo_url: string | null; logo_invert?: boolean; instagram_url: string | null; metadata_synced_at: string | null; is_active: boolean; is_featured: boolean; catalog_enabled?: boolean; product_count?: number | string; storefront_status?: "unknown" | "open" | "closed"; storefront_status_reason?: string | null; storefront_checked_at?: string | null };
type ImageRow = { source_url: string; sort_order: number; alt_text?: string | null };
type VariantRow = { external_id: string; title: string | null; price: string | number; compare_at_price: string | number | null; available: boolean; option1: string | null; option2: string | null; option3: string | null; image_url: string | null };
type ProductRow = { id: string; brand_id: string; external_id: string; handle: string; title: string; description: string; source_url: string; price: string | number; compare_at_price: string | number | null; stock_status: "in_stock" | "sold_out"; is_preorder: boolean; category: string; tags: string[]; colors: string[]; sizes: string[]; primary_image_url: string | null; last_synced_at: string; is_active: boolean; brands: BrandRow | null; product_images: ImageRow[] | null; product_variants: VariantRow[] | null; street_group: string | null; street_category: string | null; street_type: string | null; street_detail: string | null };
type PendingClassificationRow = { id: string; title: string; description: string; category: string; tags: string[]; colors: string[] };
type SyncRunRow = { id: string };
type SyncRunHistoryRow = { brand_id: string; started_at: string; completed_at: string | null; status: "running" | "success" | "failed"; product_count: number; error_message: string | null; brands: { slug: string } | null };

export type StreetBrandProfile = { slug: string; name: string; storeUrl: string; logoUrl: string | null; logoInvert: boolean; instagramUrl: string | null; productCount: number; featured: boolean; catalogEnabled: boolean; createdAt: string; storefrontStatus: "unknown" | "open" | "closed"; storefrontStatusReason: string | null; storefrontCheckedAt: string | null };
export type CatalogSyncResult = { brand: string; productCount: number; ok: boolean; error?: string };
export type ClassificationRunResult = { id: string; title: string; status: "classified" | "needs_review" | "error"; group?: string; category?: string; tags?: string[]; error?: string };
export type BrandSyncStatus = { lastSyncedAt: string | null; lastStatus: "running" | "success" | "failed" | null; lastProductCount: number | null; lastError: string | null; lastSuccessAt: string | null; lastFailureKind: "protected_storefront" | "error" | null };

// Shared between the "closed storefront" error thrown in syncSingleBrand
// below and the classification in getBrandSyncStatuses -- a closed/
// password-gated storefront is an expected "nothing to import right now"
// skip (mid-drop, pre-launch, etc), not a real scraping/classification
// failure, so every caller that surfaces sync health (the brands page, the
// admin overview's "interrupted" count) needs to tell the two apart instead
// of lumping every status='failed' row together as "something's broken".
const PROTECTED_STOREFRONT_ERROR_PREFIX = "Storefront appears password-protected or not yet live";

// The classifier is text-only now (see lib/ai-product-classifier.ts) — no
// images to fetch/send, so each call is fast and this can run a much bigger
// batch per invocation and still comfortably fit inside a route's 60s
// function timeout.
const CLASSIFICATION_BATCH_MAX = 25;
// How many brands to sync concurrently in one cron run. Every enabled brand
// is attempted every run (see syncStreetCatalog) — concurrency is what makes
// that fit inside the 60s function timeout instead of a multi-day rotation.
const CATALOG_SYNC_CONCURRENCY = 6;
const number = (value: string | number | null | undefined) => Number(value ?? 0);

function toVariantSummary(row: VariantRow) {
  return { externalId: row.external_id, title: row.title ?? "", ...streetPrices(row), available: row.available, option1: row.option1 ?? undefined, option2: row.option2 ?? undefined, option3: row.option3 ?? undefined, imageUrl: row.image_url ?? undefined };
}

function toStreetProduct(row: ProductRow): StreetProduct {
  const brand = row.brands;
  const images = [...(row.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((image) => image.source_url);
  const variants = row.product_variants ?? [];
  return { id: row.id, slug: `${brand?.slug ?? "brand"}--${row.handle}`, handle: row.handle, brandSlug: brand?.slug ?? "brand", brandName: brand?.name ?? "Unknown brand", description: row.description, sourceUrl: row.source_url, title: row.title, ...streetPrices(row), stockStatus: row.stock_status, isPreorder: row.is_preorder, primaryImage: row.primary_image_url ?? images[0] ?? "", images: images.length ? images : row.primary_image_url ? [row.primary_image_url] : [], colors: row.colors ?? [], sizes: row.sizes ?? [], category: row.category, tags: row.tags ?? [], lastSyncedAt: row.last_synced_at, streetGroup: row.street_group ?? undefined, streetCategory: row.street_category ?? undefined, streetType: row.street_type ?? undefined, streetDetail: row.street_detail ?? undefined, variantCount: variants.length, variants: variants.map(toVariantSummary) };
}

function toStreetBrand(row: BrandRow): StreetBrand {
  return { slug: row.slug, name: row.name, storeUrl: row.store_url, logoUrl: row.logo_url ?? undefined, featured: row.is_featured, catalogEnabled: row.catalog_enabled ?? true };
}

// Emergency fallback only — the catalog page itself now always reads through
// lib/catalog-page.ts's paginated getCatalogPage, which queries Supabase
// directly for one page at a time instead of loading every product. This
// still-unpaginated full read stays as a last resort for getCatalog() (see
// lib/catalog.ts) when that paginated path can't run at all. Capped so even
// that fallback can't pull the whole ~10k-product catalog, with full joins,
// into memory at once.
const STORED_CATALOG_FALLBACK_CAP = 2000;

export async function getStoredCatalog(): Promise<StreetProduct[] | null> {
  if (!hasSupabaseCatalog()) return null;
  try {
    const rows = await supabaseRestAll<ProductRow[]>("products?select=*,brands(*),product_images(*),product_variants(*)&is_active=eq.true&is_hidden=eq.false&order=updated_at.desc,id.desc", 500, STORED_CATALOG_FALLBACK_CAP);
    return rows.map(toStreetProduct);
  } catch (error) {
    console.error("Street database catalog read failed", error);
    return null;
  }
}

/** Lightweight slug list used by generateStaticParams — fetches only handle + brand slug, not full product data. */
export async function getAllProductSlugs(): Promise<string[]> {
  if (!hasSupabaseCatalog()) return [];
  try {
    type SlugRow = { handle: string; brands: { slug: string } | null };
    const rows = await supabaseRestAll<SlugRow[]>("products?select=handle,brands(slug)&is_active=eq.true&is_hidden=eq.false&order=id.asc");
    return rows.map((row) => `${row.brands?.slug ?? "brand"}--${row.handle}`);
  } catch {
    return [];
  }
}

/** Lightweight slug + last-synced-at list for the sitemap — same shape of query as getAllProductSlugs, but also carries last_synced_at so app/sitemap.ts doesn't need the full nested getStoredCatalog() join (products+images+variants) just to build URL entries. */
export async function getAllProductSitemapEntries(): Promise<Array<{ slug: string; lastSyncedAt: string }>> {
  if (!hasSupabaseCatalog()) return [];
  try {
    type SitemapRow = { handle: string; last_synced_at: string; brands: { slug: string } | null };
    const rows = await supabaseRestAll<SitemapRow[]>("products?select=handle,last_synced_at,brands(slug)&is_active=eq.true&is_hidden=eq.false&order=last_synced_at.desc,id.desc");
    return rows.map((row) => ({ slug: `${row.brands?.slug ?? "brand"}--${row.handle}`, lastSyncedAt: row.last_synced_at }));
  } catch {
    return [];
  }
}

/**
 * Every brand Street knows about — DB rows (including brands added through
 * /admin/brands/new) layered over the static STREET_BRANDS seed list. The
 * DB is the source of truth once Supabase is configured; the static array
 * only matters as a fallback (local dev without Supabase, or first boot).
 */
export async function getAllBrands(): Promise<StreetBrand[]> {
  const fallback = new Map<string, StreetBrand>(STREET_BRANDS.map((brand) => [brand.slug, brand]));
  if (!hasSupabaseCatalog()) return [...fallback.values()];
  try {
    const rows = await supabaseRest<BrandRow[]>("brands?select=slug,name,store_url,logo_url,is_active,is_featured,catalog_enabled&is_active=eq.true&order=name.asc");
    for (const row of rows) fallback.set(row.slug, toStreetBrand(row));
    return [...fallback.values()];
  } catch (error) {
    console.error("Street brand list read failed", error);
    return [...fallback.values()];
  }
}

/** Brands switched off for sale in admin. They drop out of the shop's brand list, filters, search and sitemap. */
export async function getNotForSaleBrandSlugs(): Promise<Set<string>> {
  if (!hasSupabaseCatalog()) return new Set();
  try {
    const rows = await supabaseRest<Array<{ slug: string }>>("brands?select=slug&resale_enabled=eq.false&is_active=eq.true&limit=500", { revalidateSeconds: 60 });
    return new Set(rows.map((row) => row.slug));
  } catch (error) {
    console.error("Street not-for-sale brand read failed", error);
    return new Set();
  }
}

export async function getBrandBySlug(slug: string): Promise<StreetBrand | null> {
  if (hasSupabaseCatalog()) {
    try {
      const rows = await supabaseRest<BrandRow[]>(`brands?select=slug,name,store_url,logo_url,is_active,is_featured,catalog_enabled&slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&limit=1`, { noStore: true });
      if (rows[0]) return toStreetBrand(rows[0]);
    } catch (error) {
      console.error("Street brand lookup failed", error);
    }
  }
  return STREET_BRANDS.find((brand) => brand.slug === slug) ?? null;
}

/** Normalized root domain (no protocol, no "www.") for duplicate-brand detection. */
export function rootDomain(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Finds an existing brand whose store URL shares the same root domain, regardless of slug/name. Used to block adding a brand that's already onboarded. */
export async function findBrandByDomain(url: string): Promise<StreetBrand | null> {
  const domain = rootDomain(url);
  if (!domain) return null;
  const brands = await getAllBrands();
  return brands.find((brand) => rootDomain(brand.storeUrl) === domain) ?? null;
}

export async function getBrandDirectory(): Promise<StreetBrandProfile[]> {
  const brands = await getAllBrands();
  const fallback = new Map<string, StreetBrandProfile>(brands.map((brand) => [brand.slug, { slug: brand.slug, name: brand.name, storeUrl: brand.storeUrl, logoUrl: brand.logoUrl ?? null, logoInvert: false, instagramUrl: null, productCount: 0, featured: Boolean(brand.featured), catalogEnabled: brand.catalogEnabled ?? true, createdAt: new Date(0).toISOString(), storefrontStatus: "unknown", storefrontStatusReason: null, storefrontCheckedAt: null }]));
  if (!hasSupabaseCatalog()) return [...fallback.values()].sort((a, b) => a.name.localeCompare(b.name));
  try {
    // product_count lives right on the brands row (kept in sync by the
    // catalog-sync trigger, same mechanism as catalog_category_summaries —
    // see getHomepageBrandSummaries) so this used to also pull every active
    // product's brand_id just to re-derive the same number in memory. One
    // small query instead of a full catalog scan on every admin page load.
    const rows = await supabaseRest<(BrandRow & { created_at: string })[]>("brands?select=*&is_active=eq.true&order=name.asc");
    for (const row of rows) fallback.set(row.slug, { slug: row.slug, name: row.name, storeUrl: row.store_url, logoUrl: row.logo_url, logoInvert: Boolean(row.logo_invert), instagramUrl: row.instagram_url, productCount: Number(row.product_count ?? 0), featured: row.is_featured, catalogEnabled: row.catalog_enabled ?? true, createdAt: row.created_at, storefrontStatus: row.storefront_status ?? "unknown", storefrontStatusReason: row.storefront_status_reason ?? null, storefrontCheckedAt: row.storefront_checked_at ?? null });
    return [...fallback.values()].sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    console.error("Street brand directory read failed", error);
    return [...fallback.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

/**
 * Pending-classification count per brand slug (products.classification_status
 * = 'pending', still active). Powers the "Classifying products (x of y)"
 * progress state on /admin/brands — combined with productCount from
 * getBrandDirectory, x = productCount - pending.
 */
export async function getBrandClassificationProgress(): Promise<Map<string, number>> {
  if (!hasSupabaseCatalog()) return new Map();
  try {
    const rows = await supabaseRestAll<Array<{ brand_id: string; brands: { slug: string } | null }>>(
      "products?select=brand_id,brands(slug)&is_active=eq.true&classification_status=eq.pending&order=id.asc"
    );
    const map = new Map<string, number>();
    for (const row of rows) {
      const slug = row.brands?.slug;
      if (!slug) continue;
      map.set(slug, (map.get(slug) ?? 0) + 1);
    }
    return map;
  } catch (error) {
    console.error("Street brand classification progress read failed", error);
    return new Map();
  }
}

export type CategorySummary = { group: string; categories: string[] };

/**
 * Which taxonomy groups/categories currently have at least one live,
 * classified product — powers the header's "Categories" mega-menu (rendered
 * on every single page) so it never links somewhere empty. This used to scan
 * every active product's street_group/street_category on every page load to
 * work this out live; it now reads catalog_category_summaries instead, a
 * small precomputed table (one row per group/category with its current
 * product count) that a Supabase trigger keeps in sync as products change —
 * see refresh_catalog_category_summaries, called from the daily catalog-sync
 * cron. A handful of rows instead of the whole catalog, every page load.
 */
export async function getActiveCategorySummary(): Promise<CategorySummary[]> {
  if (!hasSupabaseCatalog()) return [];
  try {
    const rows = await supabaseRest<Array<{ group_name: string; category_name: string; product_count: number | string }>>(
      "catalog_category_summaries?select=group_name,category_name,product_count&order=category_name.asc"
    );
    const byGroup = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.group_name || !row.category_name || Number(row.product_count ?? 0) <= 0 || isKeptOutOfStore(row.category_name)) continue;
      if (!byGroup.has(row.group_name)) byGroup.set(row.group_name, new Set());
      byGroup.get(row.group_name)!.add(row.category_name);
    }
    // Taxonomy order (Footwear, Apparel, Accessories, ...), not row order.
    return Object.keys(STREET_TAXONOMY)
      .filter((group) => byGroup.has(group))
      .map((group) => ({ group, categories: categoriesForGroup(group).filter((category) => byGroup.get(group)!.has(category)) }));
  } catch (error) {
    console.error("Street category summary read failed", error);
    return [];
  }
}

export type CategoryShowcaseItem = { group: string; category: string; count: number; imageUrl: string | null };

/**
 * Top categories by live product count, each with a representative image
 * (the most recently synced product's photo in that category) - powers the
 * homepage's "Shop by category" tiles. Same client-side-aggregate approach
 * as getActiveCategorySummary above (PostgREST has no GROUP BY endpoint),
 * just also tracking a count and a photo per bucket instead of only which
 * categories exist.
 */
export async function getHomepageCategoryShowcase(limit = 8): Promise<CategoryShowcaseItem[]> {
  if (!hasSupabaseCatalog()) return [];
  try {
    const rows = await supabaseRestAll<Array<{ street_group: string | null; street_category: string | null; primary_image_url: string | null }>>(
      "products?select=street_group,street_category,primary_image_url&is_active=eq.true&is_hidden=eq.false&street_group=not.is.null&street_category=not.is.null&street_category=neq.&order=last_synced_at.desc,id.desc"
    );
    const byKey = new Map<string, CategoryShowcaseItem>();
    for (const row of rows) {
      if (!row.street_group || !row.street_category) continue;
      const key = `${row.street_group}::${row.street_category}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
        // Rows are newest-first, so whichever row we saw first for this key
        // already has the newest photo - don't overwrite it with an older one.
      } else {
        byKey.set(key, { group: row.street_group, category: row.street_category, count: 1, imageUrl: row.primary_image_url });
      }
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count).slice(0, limit);
  } catch (error) {
    console.error("Street category showcase read failed", error);
    return [];
  }
}

// Short cache on purpose: this feeds the admin health items ("Last successful sync"), which showed 20-hour-old data against a fresh 05:00 run when it used the 1-hour catalog cache.
/** Most recent catalog_sync_runs row per brand, keyed by brand slug — powers the "last updated" column in /admin/brands. */
export const getBrandSyncStatuses = cache(async (): Promise<Map<string, BrandSyncStatus>> => {
  if (!hasSupabaseCatalog()) return new Map();
  try {
    const rows = await supabaseRest<SyncRunHistoryRow[]>("catalog_sync_runs?select=brand_id,started_at,completed_at,status,product_count,error_message,brands(slug)&order=started_at.desc&limit=300", { revalidateSeconds: 60 });
    const map = new Map<string, BrandSyncStatus>();
    const successSeen = new Set<string>();
    for (const row of rows) {
      const slug = row.brands?.slug;
      if (!slug) continue;
      if (!map.has(slug)) {
        // rows are newest-first, so the first hit per slug is the latest attempt
        map.set(slug, {
          lastSyncedAt: row.completed_at ?? row.started_at,
          lastStatus: row.status,
          lastProductCount: row.product_count,
          lastError: row.error_message,
          lastSuccessAt: null,
          lastFailureKind: row.status === "failed" ? (row.error_message?.startsWith(PROTECTED_STOREFRONT_ERROR_PREFIX) ? "protected_storefront" : "error") : null,
        });
      }
      // Separately, the first success per slug (still newest-first) is the
      // most recent run that actually refreshed the catalog -- distinct from
      // "latest attempt" above whenever the newest run failed or was skipped,
      // so a brand's real catalog freshness never hides behind a more recent
      // no-op attempt.
      if (row.status === "success" && !successSeen.has(slug)) {
        successSeen.add(slug);
        map.get(slug)!.lastSuccessAt = row.completed_at ?? row.started_at;
      }
    }
    return map;
  } catch (error) {
    console.error("Street brand sync status read failed", error);
    return new Map();
  }
});

async function getExistingBrand(slug: string) {
  // noStore: this feeds an upsert decision, so it must never read a stale cached row.
  const rows = await supabaseRest<BrandRow[]>(`brands?select=*&slug=eq.${encodeURIComponent(slug)}`, { noStore: true });
  return rows[0] ?? null;
}

async function upsertBrand(brand: StreetBrand, metadata?: BrandMetadata) {
  const existing = await getExistingBrand(brand.slug);
  const rows = await supabaseRest<BrandRow[]>("brands?on_conflict=slug", {
    method: "POST",
    body: {
      slug: brand.slug,
      name: brand.name,
      store_url: brand.storeUrl,
      logo_url: metadata?.logoUrl ?? brand.logoUrl ?? existing?.logo_url ?? null,
      logo_invert: existing?.logo_invert ?? false,
      instagram_url: metadata?.instagramUrl ?? existing?.instagram_url ?? null,
      metadata_synced_at: metadata ? new Date().toISOString() : existing?.metadata_synced_at ?? null,
      is_active: true,
      is_featured: Boolean(brand.featured),
      catalog_enabled: brand.catalogEnabled ?? existing?.catalog_enabled ?? true,
    },
    prefer: "resolution=merge-duplicates,return=representation",
  });
  if (!rows[0]) throw new Error(`Could not save ${brand.name}.`);
  return rows[0];
}

/**
 * Creates (or updates) a brand row from just a slug/name/store URL — the
 * admin "add new brand" wizard's step 1. New brands start with
 * catalog_enabled=false so they don't get swept into the next automatic
 * daily sync before their logo is set and their first import has actually
 * been reviewed; the wizard flips it on once the admin runs the import step.
 */
export async function createBrandDraft(input: { slug: string; name: string; storeUrl: string }): Promise<StreetBrand> {
  if (!hasSupabaseCatalog()) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  try {
    const row = await upsertBrand({ slug: input.slug, name: input.name, storeUrl: input.storeUrl, catalogEnabled: false });
    return toStreetBrand(row);
  } catch (error) {
    // brands_active_store_domain_key (see migration 20260922_brands_unique_
    // store_domain) is the database-level backstop for the same check
    // findBrandByDomain does above in startBrandOnboarding -- it only trips
    // when two "add brand" submissions for the same domain race each other
    // past that app-level check (e.g. a double form submit). Turn the raw
    // Postgres unique-violation message into the same friendly error the
    // app-level check gives.
    const message = error instanceof Error ? error.message : "";
    if (message.includes("brands_active_store_domain_key")) {
      const existing = await findBrandByDomain(input.storeUrl);
      const hostname = existing ? new URL(existing.storeUrl).hostname.replace(/^www\./, "") : new URL(input.storeUrl).hostname.replace(/^www\./, "");
      throw new Error(`${existing?.name ?? "Another brand"} is already in Street's catalog (same domain: ${hostname}).`);
    }
    throw error;
  }
}

export async function setBrandCatalogEnabled(slug: string, enabled: boolean) {
  if (!hasSupabaseCatalog()) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  await supabaseRest(`brands?slug=eq.${encodeURIComponent(slug)}`, { method: "PATCH", body: { catalog_enabled: enabled }, prefer: "return=minimal" });
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, callback: (item: T) => Promise<R>) {
  const results: R[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await callback(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function syncBrandDirectory() {
  if (!hasSupabaseCatalog()) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const brands = await getAllBrands();
  return mapWithConcurrency(brands, 5, async (brand) => {
    try {
      const metadata = await fetchBrandMetadata(brand);
      await upsertBrand(brand, metadata);
      return { brand: brand.slug, logoFound: Boolean(metadata.logoUrl), instagramFound: Boolean(metadata.instagramUrl), ok: true as const };
    } catch (error) {
      return { brand: brand.slug, logoFound: false, instagramFound: false, ok: false as const, error: error instanceof Error ? error.message : "Metadata sync failed" };
    }
  });
}

function databaseProduct(brandId: string, product: ImportedProduct) {
  return { brand_id: brandId, external_id: product.externalId, handle: product.handle, title: product.title, description: product.description, source_url: product.sourceUrl, price: product.price, compare_at_price: product.compareAtPrice ?? null, stock_status: product.stockStatus, is_preorder: product.isPreorder, category: product.category, tags: product.tags, colors: product.colors, sizes: product.sizes, primary_image_url: product.images[0] ?? null, is_active: true, last_synced_at: new Date().toISOString() };
}

type ExistingProductRow = { id: string; is_active: boolean; external_id: string; handle: string; price: string | number; compare_at_price: string | number | null; stock_status: "in_stock" | "sold_out"; is_preorder: boolean; title: string; category: string; tags: string[]; colors: string[]; sizes: string[];
  product_variants?: Pick<VariantRow, "external_id" | "price" | "compare_at_price" | "available">[];
};

// A change to a second size need not affect the displayed product price.
function variantsChanged(row: ExistingProductRow, incoming: ImportedProduct) {
  const existing = new Map((row.product_variants ?? []).map(v => [v.external_id, v]));
  return existing.size !== incoming.variants.length || incoming.variants.some(v => {
    const prev = existing.get(v.externalId);
    return !prev || Number(prev.price) !== v.price || Number(prev.compare_at_price ?? 0) !== (v.compareAtPrice ?? 0) || prev.available !== v.available;
  });
}

/** Same page-looping shape as supabaseRestAll, but noStore — for reads that feed a same-run diff/write decision and can't risk a cached snapshot. */
async function fetchAllNoStore<T>(path: string, pageSize = 500): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  while (true) {
    const { data, total } = await supabaseRestPage<T>(path, { from, to: from + pageSize - 1 }, { noStore: true });
    all.push(...data);
    if (data.length < pageSize || all.length >= total) return all;
    from += pageSize;
  }
}

/** Signature of the fields that matter for "did this product change" — price, stock, preorder flag, title/category, and tag/color/size options. Deliberately excludes photos: catching a photo-only change would mean joining product_images into every brand's daily diff check, which defeats the point of a cheap pre-check. */
function productSignature(p: { price: number; compareAtPrice?: number; stockStatus: string; isPreorder: boolean; title: string; category: string; tags: string[]; colors: string[]; sizes: string[] }) {
  return JSON.stringify([p.price, p.compareAtPrice ?? null, p.stockStatus, p.isPreorder, p.title, p.category, [...p.tags].sort(), [...p.colors].sort(), [...p.sizes].sort()]);
}

function existingSignature(row: ExistingProductRow) {
  return productSignature({ price: number(row.price), compareAtPrice: row.compare_at_price === null ? undefined : number(row.compare_at_price), stockStatus: row.stock_status, isPreorder: row.is_preorder, title: row.title, category: row.category, tags: row.tags ?? [], colors: row.colors ?? [], sizes: row.sizes ?? [] });
}

function importedSignature(p: ImportedProduct) {
  return productSignature({ price: p.price, compareAtPrice: p.compareAtPrice ?? undefined, stockStatus: p.stockStatus, isPreorder: p.isPreorder, title: p.title, category: p.category, tags: p.tags, colors: p.colors, sizes: p.sizes });
}

/**
 * Imports (or re-imports) one brand's full catalog: fetches the source feed,
 * then writes only what actually changed. Re-running this for a brand
 * that's already in the database is exactly how "did anything sell out /
 * come back in stock / get added" is detected — every fetched product is
 * compared against what's on file (price, stock, preorder, title, category,
 * tags/colors/sizes; see productSignature), so nothing is missed. Products
 * whose signature matches what's already stored are just flipped back to
 * active — the (typically large) majority of a brand's catalog on any given
 * day — instead of being deleted and reinserted with their images/variants
 * rebuilt from scratch. Only new-or-changed products pay that cost. Used by
 * both the QStash-dispatched daily sync (app/api/qstash/sync-brand, one
 * call per brand) and the admin "sync now" / new-brand-wizard import step.
 */
export async function syncSingleBrand(brand: StreetBrand, options?: { approveLargeRemoval?: boolean }): Promise<CatalogSyncResult> {
  const brandRow = await upsertBrand(brand);
  const runRows = await supabaseRest<SyncRunRow[]>("catalog_sync_runs", { method: "POST", body: { brand_id: brandRow.id, status: "running" } });
  const runId = runRows[0]?.id;
  try {
    const [imported, existingRows, health] = await Promise.all([
      importBrandCatalog(brand),
      fetchAllNoStore<ExistingProductRow>(`products?select=id,is_active,external_id,handle,price,compare_at_price,stock_status,is_preorder,title,category,tags,colors,sizes,product_variants(external_id,price,compare_at_price,available)&brand_id=eq.${brandRow.id}&order=id.asc`),
      // No automated job currently re-checks storefront health on its own
      // schedule (see app/api/cron/storefront-health), so a manual/scheduled
      // catalog sync is the one reliable place left to keep this brand's
      // status current. Refresh it every time regardless of outcome.
      inspectStorefront(brand.storeUrl).catch((): StorefrontHealth => ({ status: "unknown", reason: "Storefront health check failed" })),
    ]);

    await supabaseRest(`brands?id=eq.${brandRow.id}`, {
      method: "PATCH",
      body: { storefront_status: health.status, storefront_status_reason: health.reason ?? null, storefront_checked_at: new Date().toISOString() },
      prefer: "return=minimal",
    }).catch(() => undefined);

    // A closed/password-gated storefront returning zero products isn't a
    // parsing failure to troubleshoot -- it's an expected "nothing to import
    // right now" state (mid-drop, pre-launch, etc). Surface that plainly
    // instead of the generic "did not return any products" message so it
    // reads correctly in the sync history and doesn't get mistaken for a bug.
    if (health.status === "closed") {
      throw new Error(`${PROTECTED_STOREFRONT_ERROR_PREFIX}${health.reason ? ` (${health.reason})` : ""} -- skipped this sync, nothing was changed.`);
    }
    if (!imported.length) throw new Error("The brand source did not return any products.");

    // A handful of brands' sources hand back the same product twice in one
    // fetch (different external_id, same handle) -- seen on merchants whose
    // paginated collection feed overlaps at a page boundary. Left alone,
    // both copies land in changedOrNew below as "new" against products'
    // (brand_id, handle) unique constraint, and the sync fails outright
    // (products_brand_id_handle_key, or product_images_product_id_sort_
    // order_key once two copies' photos both try to claim the same
    // product_id's sort_order slots). De-dupe by handle up front -- last
    // occurrence wins, since a later page is never less current than an
    // earlier one for the same product.
    const dedupedImported = [...new Map(imported.filter((product) => !isJunkProduct(product)).map((product) => [product.handle, product])).values()];

    const existingByExternalId = new Map(existingRows.map((row) => [row.external_id, row]));
    // Some brands' source platforms (seen on Shopify) occasionally reissue a
    // product's internal id while its handle/slug stays the same -- typically
    // an unpublish-then-republish rather than an in-place edit. Matching only
    // on external_id then makes that product look brand new to this diff,
    // but the products table also has a separate unique constraint on
    // (brand_id, handle) -- so inserting it as "new" collides with the row
    // that already owns that handle and fails the whole sync batch with
    // products_brand_id_handle_key instead of just updating it. Detect that
    // case up front and relink the existing row's id to the new external_id
    // rather than attempting a fresh insert.
    const existingByHandle = new Map(existingRows.map((row) => [row.handle, row]));
    const importedExternalIds = new Set(dedupedImported.map((product) => product.externalId));
    function relinkTarget(product: ImportedProduct): ExistingProductRow | undefined {
      if (existingByExternalId.has(product.externalId)) return undefined;
      const byHandle = existingByHandle.get(product.handle);
      if (!byHandle || importedExternalIds.has(byHandle.external_id)) return undefined;
      return byHandle;
    }

    const changedOrNew = dedupedImported.filter((product) => {
      const existing = existingByExternalId.get(product.externalId);
      // Handle isn't part of productSignature (see existingSignature/
      // importedSignature) -- a source that renames a product's slug with
      // nothing else about it changing was therefore treated as "unchanged"
      // and skipped entirely, silently leaving its DB row's handle stale.
      // Worse, if a *different* product then claims that now-legitimately-
      // free handle, the stale row is still occupying it and the insert
      // fails products_brand_id_handle_key (seen on katalyststudios).
      // Treat a handle change as a change too, so the rename always goes
      // through the update path (and its handle-vacating update above) even
      // when nothing else on the product moved.
      return !existing || existing.handle !== product.handle || existingSignature(existing) !== importedSignature(product) || variantsChanged(existing, product);
    });
    const changedExternalIds = new Set(changedOrNew.map((product) => product.externalId));
    const unchangedEntries = dedupedImported
      .map((product) => ({ product, existing: existingByExternalId.get(product.externalId) }))
      .filter((entry): entry is { product: ImportedProduct; existing: ExistingProductRow } => entry.existing !== undefined && !changedExternalIds.has(entry.existing.external_id));
    const unchangedIds = unchangedEntries.map((entry) => entry.existing.id);

    // Work out up front which products on file the feed no longer contains.
    // Nothing is deactivated before the new data is written (a crash mid-sync
    // used to leave the whole brand hidden), and a feed that would remove a
    // large share of the brand (a partial page, a changed layout) stops here
    // with nothing changed unless an admin approved the removal.
    const seenIds = new Set<string>();
    for (const product of dedupedImported) {
      const existing = existingByExternalId.get(product.externalId) ?? relinkTarget(product);
      if (existing) seenIds.add(existing.id);
    }
    const removalPlan = planRemovals(existingRows, seenIds);
    if (removalPlan.needsApproval && !options?.approveLargeRemoval) {
      throw new Error(largeRemovalMessage(removalPlan, dedupedImported.length));
    }

    // A brand with a large, mostly-stable catalog (200+ products) can leave
    // unchangedIds with hundreds of UUIDs -- a single `id=in.(...)` query
    // string for all of them can run past PostgREST/the proxy's URL length
    // limit and come back silently truncated rather than erroring, which
    // then makes the missing-images check below think some brand's products
    // have no photos when they do and re-insert a full image set for
    // whichever ones happen to already have one, colliding with what's
    // already there (seen on shampoooty, 6pm-season and others -- all
    // large catalogs). Chunk both id-list queries so no single request URL
    // can grow large enough to hit that limit.
    const ID_CHUNK_SIZE = 100;
    const idChunks = <T,>(ids: T[]) => { const chunks: T[][] = []; for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) chunks.push(ids.slice(i, i + ID_CHUNK_SIZE)); return chunks; };

    if (unchangedIds.length) {
      await Promise.all(idChunks(unchangedIds).map((chunk) => supabaseRest(`products?id=in.(${chunk.join(",")})`, { method: "PATCH", body: { is_active: true, last_synced_at: new Date().toISOString() }, prefer: "return=minimal" })));

      // Self-heal a product that ended up with primary_image_url set but zero
      // product_images rows. That happens because the products upsert and the
      // product_images insert below are two separate, non-transactional
      // requests -- if the first commits and the second then fails (a bad
      // row, a timeout, a payload limit), the product is left photo-less in
      // product_images forever, since photo-only differences are
      // deliberately excluded from the change signature above and every
      // later sync sees the product as unchanged. Check which of this run's
      // unchanged products are missing product_images and backfill just
      // those from the source data already fetched above.
      // Uses the products_with_images RPC (distinct product_id per input
      // id) rather than a raw product_images select -- a raw select
      // returns one row per IMAGE, and an image-dense brand's 100-id
      // chunk can return 1000+ rows and get silently truncated by
      // PostgREST's default max-rows cap, making already-imaged products
      // look photo-less and triggering a duplicate insert (seen on
      // shampoooty, avg 16.4 images/product, and trendtvision).
      const withImages = new Set<string>();
      const imageCheckChunks = await Promise.all(idChunks(unchangedIds).map((chunk) => supabaseRest<Array<{ product_id: string }>>("rpc/products_with_images", { method: "POST", body: { p_ids: chunk }, noStore: true })));
      imageCheckChunks.flat().forEach((row) => withImages.add(row.product_id));
      const repairImages = unchangedEntries
        .filter((entry) => entry.product.images.length && !withImages.has(entry.existing.id))
        .flatMap((entry) => entry.product.images.map((sourceUrl, sortOrder) => ({ product_id: entry.existing.id, source_url: sourceUrl, sort_order: sortOrder, alt_text: entry.product.title })));
      if (repairImages.length) await supabaseRest("product_images", { method: "POST", body: repairImages, prefer: "return=minimal" });
    }

    if (changedOrNew.length) {
      const relinkIds = new Map(changedOrNew.map((product) => [product.externalId, relinkTarget(product)?.id]).filter((entry): entry is [string, string] => Boolean(entry[1])));
      const normalProducts = changedOrNew.filter((product) => !relinkIds.has(product.externalId));
      const relinkedProducts = changedOrNew.filter((product) => relinkIds.has(product.externalId));

      const saved: Array<{ id: string; external_id: string }> = [];
      if (normalProducts.length) {
        // Split into updates-to-an-existing-row vs brand new inserts, and
        // run updates first. A source occasionally frees up a handle by
        // renaming one product (its external_id is unchanged, so it's an
        // "update" here) onto a new slug in the very same sync that gives a
        // different, genuinely new product that freed-up handle. Batching
        // both together in one upsert makes success depend on row-processing
        // order inside Postgres -- the new product's insert can land before
        // the rename's update actually vacates the handle and fail
        // products_brand_id_handle_key even though the end state is
        // perfectly valid. Committing the renames first guarantees the
        // handle is free by the time anything tries to claim it.
        const updates = normalProducts.filter((product) => existingByExternalId.has(product.externalId));
        const inserts = normalProducts.filter((product) => !existingByExternalId.has(product.externalId));
        if (updates.length) {
          saved.push(...await supabaseRest<Array<{ id: string; external_id: string }>>("products?on_conflict=brand_id,external_id", { method: "POST", body: updates.map((product) => databaseProduct(brandRow.id, product)), prefer: "resolution=merge-duplicates,return=representation" }));
        }
        if (inserts.length) {
          saved.push(...await supabaseRest<Array<{ id: string; external_id: string }>>("products?on_conflict=brand_id,external_id", { method: "POST", body: inserts.map((product) => databaseProduct(brandRow.id, product)), prefer: "resolution=merge-duplicates,return=representation" }));
        }
      }
      if (relinkedProducts.length) {
        // Upsert by primary key instead of (brand_id, external_id): these
        // rows already own their handle under a different, stale
        // external_id, so a plain insert would collide with
        // products_brand_id_handle_key.
        saved.push(...await supabaseRest<Array<{ id: string; external_id: string }>>("products?on_conflict=id", { method: "POST", body: relinkedProducts.map((product) => ({ id: relinkIds.get(product.externalId), ...databaseProduct(brandRow.id, product) })), prefer: "resolution=merge-duplicates,return=representation" }));
      }

      const ids = new Map(saved.map((product) => [product.external_id, product.id]));
      // Images are replaced as a set. Variants are upserted below before any
      // stale rows are removed: a large catalog sync must never leave a
      // product with no purchasable variants just because the final bulk
      // request timed out (the failure that affected King Spider).
      await Promise.all(saved.map((product) => supabaseRest(`product_images?product_id=eq.${product.id}`, { method: "DELETE", prefer: "return=minimal" })));
      const images = changedOrNew.flatMap((product) => { const productId = ids.get(product.externalId); return productId ? product.images.map((sourceUrl, sortOrder) => ({ product_id: productId, source_url: sourceUrl, sort_order: sortOrder, alt_text: product.title })) : []; });
      const variants = changedOrNew.flatMap((product) => { const productId = ids.get(product.externalId); return productId ? product.variants.map((variant) => ({ product_id: productId, external_id: variant.externalId, title: variant.title || null, price: variant.price, compare_at_price: variant.compareAtPrice ?? null, available: variant.available, option1: variant.option1 ?? null, option2: variant.option2 ?? null, option3: variant.option3 ?? null, image_url: variant.imageUrl ?? null })) : []; });
      if (images.length) {
        await Promise.all(chunkIds(images, 250).map((chunk) => supabaseRest("product_images", { method: "POST", body: chunk, prefer: "return=minimal" })));
      }
      if (variants.length) {
        // PostgREST and the proxy can reject a many-thousand-row request even
        // when each individual row is valid. Keep requests bounded and merge
        // by the product/variant key so existing rows remain available while
        // the refresh is being written.
        await Promise.all(chunkIds(variants, 250).map((chunk) => supabaseRest("product_variants?on_conflict=product_id,external_id", {
          method: "POST",
          body: chunk,
          prefer: "resolution=merge-duplicates,return=minimal",
        })));
      }

      // Remove variants that disappeared from the source only after every new
      // variant was safely written. This makes a failed sync recoverable on
      // the next attempt instead of creating a zero-variant product.
      const staleDeletes: Promise<unknown>[] = [];
      for (const product of changedOrNew) {
        const productId = ids.get(product.externalId);
        if (!productId) continue;
        const previous = existingByExternalId.get(product.externalId) ?? relinkTarget(product);
        // An empty variant list is an incomplete source response, not proof
        // that every purchasable option disappeared. Keep the last known
        // variants so a transient feed failure cannot break checkout.
        if (!product.variants.length) continue;
        const incoming = new Set(product.variants.map((variant) => variant.externalId));
        const stale = (previous?.product_variants ?? []).map((variant) => variant.external_id).filter((externalId) => !incoming.has(externalId));
        for (const chunk of chunkIds(stale, 100)) {
          if (!chunk.length) continue;
          const filter = chunk.map((externalId) => encodeURIComponent(externalId)).join(",");
          staleDeletes.push(supabaseRest(`product_variants?product_id=eq.${productId}&external_id=in.(${filter})`, { method: "DELETE", prefer: "return=minimal" }));
        }
      }
      if (staleDeletes.length) await Promise.all(staleDeletes);
    }

    // Last step: take only the products the feed dropped off the site. Seen
    // products were never deactivated, so a failure before this point leaves
    // the brand fully live and the next sync finishes the job.
    if (removalPlan.removeIds.length) {
      await Promise.all(chunkIds(removalPlan.removeIds).map((chunk) => supabaseRest(`products?id=in.(${chunk.join(",")})`, { method: "PATCH", body: { is_active: false }, prefer: "return=minimal" })));
    }

    if (runId) await supabaseRest(`catalog_sync_runs?id=eq.${runId}`, { method: "PATCH", body: { status: "success", completed_at: new Date().toISOString(), product_count: dedupedImported.length }, prefer: "return=minimal" });
    return { brand: brand.slug, productCount: dedupedImported.length, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown sync error";
    if (runId) await supabaseRest(`catalog_sync_runs?id=eq.${runId}`, { method: "PATCH", body: { status: "failed", completed_at: new Date().toISOString(), error_message: message }, prefer: "return=minimal" }).catch(() => undefined);
    return { brand: brand.slug, productCount: 0, ok: false, error: message };
  }
}

export async function classifyPendingProducts(requestedLimit?: number, brandSlug?: string) {
  if (!hasSupabaseCatalog()) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const limit = Math.max(1, Math.min(CLASSIFICATION_BATCH_MAX, Math.floor(requestedLimit ?? 1)));
  const params = new URLSearchParams();
  params.set("select", brandSlug ? "id,title,description,category,tags,colors,brands!inner(slug)" : "id,title,description,category,tags,colors");
  params.set("classification_status", "eq.pending");
  params.set("is_active", "eq.true");
  params.set("order", "created_at.asc");
  params.set("limit", String(limit));
  if (brandSlug) params.set("brands.slug", `eq.${brandSlug}`);

  // noStore: this drives which rows get patched next, so it must reflect the latest status.
  const pending = await supabaseRest<PendingClassificationRow[]>(`products?${params.toString()}`, { noStore: true });
  const results: ClassificationRunResult[] = [];

  for (const product of pending) {
    try {
      const input = {
        title: product.title,
        description: product.description,
        sourceCategory: product.category,
        sourceTags: product.tags ?? [],
        sourceColors: product.colors ?? [],
      };
      const first = await classifyProductWithAI(input);
      let classification: ProductClassification = first.classification;
      let model = first.model;
      let pass = 1;
      let firstGuess: ProductClassification | null = null;
      // 2nd pass: only for products the 1st pass was unsure about, one at a time.
      // A failed 2nd pass never loses the 1st answer; the product just stays in review.
      if (classification.confidence === "low") {
        try {
          const second = await classifyProductSecondPass(input, first.classification);
          firstGuess = first.classification;
          classification = second.classification;
          model = second.model;
          pass = 2;
        } catch (secondError) {
          console.warn("2nd classification pass failed", product.id, secondError instanceof Error ? secondError.message : secondError);
        }
      }
      const status = classification.confidence === "low" ? "needs_review" : "classified";
      await supabaseRest(`products?id=eq.${product.id}`, {
        method: "PATCH",
        body: {
          street_group: classification.group,
          street_category: classification.category,
          street_type: classification.type,
          street_detail: classification.detail,
          street_activity: classification.activity,
          street_tags: classification.tags,
          street_colors: classification.colors,
          classification_status: status,
          classification_confidence: classification.confidence,
          classification_model: model,
          classification_version: 2,
          classification_pass: pass,
          classification_first_guess: firstGuess ? { group: firstGuess.group, category: firstGuess.category, type: firstGuess.type, detail: firstGuess.detail, confidence: firstGuess.confidence } : null,
          classified_at: new Date().toISOString(),
          classification_error: null,
        },
        prefer: "return=minimal",
      });
      results.push({ id: product.id, title: product.title, status, group: classification.group, category: classification.category, tags: classification.tags });
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI classification failed";
      await supabaseRest(`products?id=eq.${product.id}`, {
        method: "PATCH",
        body: { classification_status: "error", classification_error: message },
        prefer: "return=minimal",
      }).catch(() => undefined);
      results.push({ id: product.id, title: product.title, status: "error", error: message });
    }
  }

  return { limit, found: pending.length, results };
}

/**
 * Every brand's catalog, synced once daily by Vercel Cron (see
 * app/api/cron/catalog/route.ts) — this is what surfaces new products, newly
 * sold-out items, restocks, and size availability changes for every brand,
 * not just a rotating subset. Runs with bounded concurrency so it fits
 * inside the route's 60s timeout; if it doesn't quite finish, whatever
 * completed is already saved and tomorrow's run picks up the rest — brands
 * aren't marked "done" for the day, so a slow run just means a brand's
 * refresh lands a bit later, never that it gets skipped.
 */
export async function syncStreetCatalog(): Promise<{ totalEnabled: number; results: CatalogSyncResult[] }> {
  if (!hasSupabaseCatalog()) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const brands = (await getAllBrands()).filter((brand) => brand.catalogEnabled);
  const results = await mapWithConcurrency(brands, CATALOG_SYNC_CONCURRENCY, syncSingleBrand);
  return { totalEnabled: brands.length, results };
}
