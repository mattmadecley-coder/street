import { shopCategories } from "@/lib/shop-categories";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { Header, Footer, ProductCard } from "@/components/storefront";
import { CategorySidebar } from "@/components/category-sidebar";
import { PriceRangeSlider } from "@/components/price-slider";
import { CatalogChips, CatalogNoResults } from "@/components/catalog-chips";
import { CatalogFilterBar } from "@/components/catalog-filter-bar";
import { CatalogGrid } from "@/components/catalog-grid";
import { brandSlugsOf, catalogHref, hasActiveFilters, type CatalogParams } from "@/lib/catalog-params";
import "./catalog.css";
import { getCatalog, type StreetProduct } from "@/lib/catalog";
import {
  balanceProductsForRelevance,
  CATALOG_PAGE_SIZE,
  filterProductsForSearch,
  getCatalogPage,
  normalizeCatalogSort,
} from "@/lib/catalog-page";
import { getAllBrands, getNotForSaleBrandSlugs } from "@/lib/catalog-store";
import { logSiteEvent } from "@/lib/analytics";

// This route reads searchParams, so Next renders it per request. The underlying
// Supabase reads remain cached by lib/supabase-rest.ts.

export type Params = CatalogParams;

const COLOR_SWATCHES: Record<string, string> = {
  black: "#101010",
  white: "#ffffff",
  gray: "#9c9a94",
  grey: "#9c9a94",
  blue: "#3b5b92",
  navy: "#1f2a44",
  green: "#4a5d3a",
  army: "#5b5a3f",
  brown: "#6b4a35",
  tan: "#c9b291",
  cream: "#f0e6d2",
  red: "#a4302a",
  purple: "#5b4178",
  yellow: "#d9b23c",
  pink: "#d998ab",
  camo: "linear-gradient(135deg,#4b5320 25%,#736c46 25% 50%,#2f331d 50% 75%,#5b5a3f 75%)",
};
const colors = Object.keys(COLOR_SWATCHES);
const LIGHT_SWATCHES = new Set(["white", "cream", "tan", "yellow"]);

const BOTTOMS_WAIST_CATEGORIES = new Set(["Jeans", "Pants", "Shorts", "Sweatpants", "Trousers", "Joggers", "Skirts"]);
function sizeOptionsForFilter(group?: string, category?: string): string[] | null {
  if (!group) return null;
  if (group === "Footwear") return ["4", "4.5", "5", "5.5", "6", "6.5", "7", "7.5", "8", "8.5", "9", "9.5", "10", "10.5", "11", "11.5", "12", "13", "14"];
  if (category && BOTTOMS_WAIST_CATEGORIES.has(category)) return ["26", "28", "29", "30", "31", "32", "33", "34", "36", "38", "40", "42"];
  if (group === "Apparel") return ["XXS", "XS", "S", "M", "L", "XL", "XXL"];
  if (category === "Hats") return ["S/M", "L/XL", "One Size"];
  return ["One Size"];
}

// Keep in sync with app/robots.ts — these params create effectively
// unbounded combinations (free text, continuous ranges, pagination) rather
// than a finite set of taxonomy pages, so they're not worth indexing.
const NON_INDEXABLE_CATALOG_PARAMS = ["q", "color", "size", "min", "max", "sort", "availability", "sale", "page"] as const;

function categoryLanding(params: Params) {
  if (params.type || params.detail || params.brand || params.q) return undefined;
  return shopCategories.find(entry => entry.group === params.group && entry.category === params.category);
}

function indexableCatalogCanonical(params: Params) {
  const search = new URLSearchParams();
  const landing = categoryLanding(params);
  if (landing) return "/shop/" + landing.slug;
  const pickedBrands = brandSlugsOf(params.brand);
  for (const key of ["brand", "group", "category", "type", "detail"] as const) {
    if (key === "brand") {
      if (pickedBrands.length === 1) search.set(key, pickedBrands[0]);
    } else if (params[key]) search.set(key, params[key]!);
  }
  // A brand-only filter is the same listing as the brand's own page, so point
  // search engines at /brands/{slug} instead of indexing both.
  if (pickedBrands.length === 1 && search.size === 1) return `/brands/${encodeURIComponent(pickedBrands[0])}`;
  const query = search.toString();
  return query ? `/catalog?${query}` : "/catalog";
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  const hasNonIndexableFilter = NON_INDEXABLE_CATALOG_PARAMS.some((key) => Boolean(params[key])) || brandSlugsOf(params.brand).length !== (params.brand ? 1 : 0);
  if (hasNonIndexableFilter) {
    // Without its own canonical this inherited the root layout's "/" — so
    // every filtered catalog URL told Google it was a copy of the homepage
    // (GSC: homepage "Duplicate without user-selected canonical").
    return {
      robots: { index: false, follow: true },
      alternates: { canonical: indexableCatalogCanonical(params) },
    };
  }

  const canonical = indexableCatalogCanonical(params);
  const heading = params.detail || params.type || params.category || params.group;

  if (!heading && !params.brand) {
    return {
      title: "Shop all",
      description: "Shop every independent streetwear brand on Street in one catalog — filter by category, size, and price.",
      alternates: { canonical },
    };
  }

  if (params.brand) {
    const brand = (await getAllBrands()).find((entry) => entry.slug === params.brand);
    const label = heading ? `${heading} from ${brand?.name ?? params.brand}` : brand?.name ?? params.brand;
    return {
      title: label,
      description: `Shop ${label} on Street — independent streetwear, bought straight from the brand.`,
      alternates: { canonical },
    };
  }

  return {
    title: heading,
    description: `Shop ${heading} from independent streetwear brands on Street.`,
    alternates: { canonical },
  };
}

function numberOrUndefined(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}


function toggleHref(params: Params, key: "color" | "size", value: string) {
  const next: Params = { ...params, page: undefined, [key]: params[key] === value ? undefined : value };
  return catalogHref(next, 1);
}

function clearParamHref(params: Params, key: keyof Params) {
  return catalogHref({ ...params, [key]: undefined }, 1);
}

function CatalogHiddenFields({ params, exclude = [] }: { params: Params; exclude?: Array<keyof Params> }) {
  const excluded = new Set<keyof Params>(["page", ...exclude]);
  return <>{Object.entries(params).map(([key, value]) => value && !excluded.has(key as keyof Params) ? <input key={key} type="hidden" name={key} value={value} /> : null)}</>;
}

function ColorSwatches({ params }: { params: Params }) {
  return (
    <div className="filter-block">
      <p className="filter-block-label">Color</p>
      <div className="color-swatches">
        {colors.map((value) => (
          <Link
            key={value}
            href={toggleHref(params, "color", value)}
            className={`color-swatch${params.color === value ? " active" : ""}`}
            style={{ background: COLOR_SWATCHES[value] }}
            data-light={LIGHT_SWATCHES.has(value) ? "true" : undefined}
            title={value}
            aria-label={`Filter by ${value}`}
          />
        ))}
      </div>
    </div>
  );
}

function SizeChips({ params }: { params: Params }) {
  const options = sizeOptionsForFilter(params.group, params.category);
  if (!options) return null;
  return (
    <div className="filter-block">
      <p className="filter-block-label">{params.group === "Footwear" ? "Shoe size" : "Size"}</p>
      <div className="size-options">
        {options.map((value) => <Link key={value} href={toggleHref(params, "size", value)} className={`size-chip${params.size === value ? " active" : ""}`}>{value}</Link>)}
      </div>
    </div>
  );
}

function newestTimestamp(product: StreetProduct) {
  return new Date(product.createdAt ?? product.lastSyncedAt).getTime() || 0;
}

function fallbackFilter(products: StreetProduct[], params: Params) {
  const min = numberOrUndefined(params.min) ?? 0;
  const max = numberOrUndefined(params.max) ?? Number.MAX_SAFE_INTEGER;
  const query = params.q?.trim();
  const sort = normalizeCatalogSort(params.sort);
  let filtered = products.filter((product) => (
    (!params.brand || brandSlugsOf(params.brand).includes(product.brandSlug))
    && (!params.group || product.streetGroup === params.group)
    && (!params.category || product.streetCategory === params.category)
    && (!params.type || product.streetType === params.type)
    && (!params.detail || product.streetDetail === params.detail)
    && (!params.color || product.colors.some((color) => color.toLowerCase() === params.color?.toLowerCase()))
    && (!params.size || product.sizes.includes(params.size))
    && (params.availability === "all" || !params.availability || product.stockStatus === "in_stock")
    && (params.sale !== "1" || query || (product.compareAtPrice ?? 0) > product.price)
    && product.price >= min
    && product.price <= max
  ));

  if (sort === "relevance") return balanceProductsForRelevance(filtered, query);
  if (query) filtered = filterProductsForSearch(filtered, query);
  if (sort === "price-low") return [...filtered].sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
  if (sort === "price-high") return [...filtered].sort((a, b) => b.price - a.price || a.id.localeCompare(b.id));
  // No analytics source exists in this emergency fallback, so Best sellers and
  // Newest both use a deterministic newest-first order.
  return [...filtered].sort((a, b) => newestTimestamp(b) - newestTimestamp(a) || a.id.localeCompare(b.id));
}

export default async function CatalogPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const requestedPage = Math.max(1, Math.floor(Number(params.page) || 1));
  const databasePage = await getCatalogPage({
    page: requestedPage,
    q: params.q,
    brand: params.brand,
    group: params.group,
    category: params.category,
    type: params.type,
    detail: params.detail,
    color: params.color,
    size: params.size,
    availability: params.availability,
    sale: params.sale === "1" && !params.q?.trim(),
    min: numberOrUndefined(params.min),
    max: numberOrUndefined(params.max),
    sort: params.sort,
  });

  let products: StreetProduct[];
  let total: number;
  let currentPage = requestedPage;
  let sourceLabel: string;

  if (databasePage) {
    products = databasePage.products;
    total = databasePage.total;
    currentPage = databasePage.page;
    sourceLabel = "Saved Street catalog";
  } else {
    const catalog = await getCatalog();
    const filtered = fallbackFilter(catalog.products, params);
    total = filtered.length;
    currentPage = Math.min(requestedPage, Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE)));
    products = filtered.slice((currentPage - 1) * CATALOG_PAGE_SIZE, currentPage * CATALOG_PAGE_SIZE);
    sourceLabel = catalog.source === "live" ? "Live source import — initial database sync pending" : "Source is temporarily unavailable; showing backup data.";
  }

  after(async () => {
    if (params.q?.trim()) {
      await logSiteEvent({ eventType: "search", query: params.q.trim(), resultsCount: total, path: "/catalog" });
    } else if (params.group) {
      await logSiteEvent({ eventType: "category_view", streetGroup: params.group, streetCategory: params.category, path: "/catalog" });
    }
  });

  const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
  const firstPiece = total ? (currentPage - 1) * CATALOG_PAGE_SIZE + 1 : 0;
  const lastPiece = Math.min(currentPage * CATALOG_PAGE_SIZE, total);
  const [allBrands, notForSale] = await Promise.all([getAllBrands(), getNotForSaleBrandSlugs()]);
  const brandOptions = allBrands.filter((brand) => !notForSale.has(brand.slug)).sort((a, b) => a.name.localeCompare(b.name));
  const brandNames = Object.fromEntries(brandOptions.map((brand) => [brand.slug, brand.name]));
  const heading = params.detail || params.type || params.category || params.group || (params.sort === "newest" ? "New in" : "Shop all");

  return (
    <main>
      <Header />
      <div className="shell">
        <div className="catalog-top">
          <div><h1>{heading}</h1>
            {categoryLanding(params) && <p className="category-intro">{categoryLanding(params)?.intro}</p>}
            {databasePage?.correctedQuery && <p>Showing results for <Link href={catalogHref({ ...params, q: databasePage.correctedQuery })}>{databasePage.correctedQuery}</Link> instead of &ldquo;{params.q}&rdquo;.</p>}
          </div>
          <p className="results">
            {total.toLocaleString()} {total === 1 ? "item" : "items"}{totalPages > 1 ? <> · {firstPiece.toLocaleString()}–{lastPiece.toLocaleString()}</> : null}
            {params.q && databasePage?.correctedQuery ? <Link className="link-small" href={clearParamHref(params, "q")}>Clear search</Link> : params.q ? <><br />Results for &ldquo;{params.q}&rdquo; · <Link className="link-small" href={clearParamHref(params, "q")}>Clear search</Link></> : databasePage ? null : <><br />{sourceLabel}</>}
          </p>
        </div>
        <div className="catalog-layout">
          <CategorySidebar params={params} />
          <div>
            <CatalogFilterBar params={params} brands={brandOptions} />
            <CatalogChips params={params} brandNames={brandNames} />

            <div className="filter-block">
              <p className="filter-block-label">Price</p>
              <PriceRangeSlider initialMin={numberOrUndefined(params.min)} initialMax={numberOrUndefined(params.max)} />
              <noscript>
                <form className="filters" action="/catalog" style={{ marginTop: 8, gridTemplateColumns: "1fr 1fr auto" }}>
                  <input name="min" type="number" min="0" defaultValue={params.min} placeholder="Min price" />
                  <input name="max" type="number" min="0" defaultValue={params.max} placeholder="Max price" />
                  <button type="submit">Price range</button>
                  <CatalogHiddenFields params={params} exclude={["min", "max"]} />
                </form>
              </noscript>
            </div>

            <ColorSwatches params={params} />
            <SizeChips params={params} />

            {products.length ? (
              <CatalogGrid params={params} currentPage={currentPage} total={total} pageSize={CATALOG_PAGE_SIZE} initialCount={products.length}>
                {products.map((product, index) => <ProductCard key={product.id} product={product} searchQuery={params.q} position={(currentPage - 1) * CATALOG_PAGE_SIZE + index + 1} priority={index < 2} />)}
              </CatalogGrid>
            ) : (
              <CatalogNoResults params={params} filtered={hasActiveFilters(params)} />
            )}
          </div>
        </div>
      </div>
      <Footer />
    </main>
  );
}
