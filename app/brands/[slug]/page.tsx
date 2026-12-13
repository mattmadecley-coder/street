import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Header, Footer, ProductCard } from "@/components/storefront";
import { CatalogImage } from "@/components/catalog-image";
import { CATALOG_PAGE_SIZE, getCatalogPage } from "@/lib/catalog-page";
import { getBrandDirectory, getNotForSaleBrandSlugs } from "@/lib/catalog-store";

import styles from "./brand.module.css";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const brand = (await getBrandDirectory()).find((entry) => entry.slug === slug);
  // Unknown brand: stop here so the response is a real 404 (the page body also calls notFound, but by then the 200 header may already be sent).
  if (!brand || (await getNotForSaleBrandSlugs()).has(slug)) notFound();
  const title = brand.name;
  const description = `Shop ${brand.name} on Street${brand.productCount ? `: ${brand.productCount.toLocaleString()} ${brand.productCount === 1 ? "item" : "items"}` : ""}. Worldwide shipping and 30-day returns.`;
  return {
    title,
    description,
    alternates: { canonical: `/brands/${brand.slug}` },
    openGraph: { title, description, type: "website", images: brand.logoUrl ? [{ url: brand.logoUrl }] : undefined },
    twitter: { card: "summary_large_image", title, description, images: brand.logoUrl ? [brand.logoUrl] : undefined },
  };
}

type Params = {
  availability?: string;
  sort?: string;
  page?: string;
  size?: string;
  color?: string;
  price?: string;
  min?: string;
  max?: string;
  sale?: string;
};

function parsePrice(value?: string) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents / 100 : undefined;
}

// The same filters as Shop all, in a form that fits a brand page.
const CLOTHING_SIZES = ["XXS", "XS", "S", "M", "L", "XL", "XXL"];
const SHOE_SIZES = ["4", "4.5", "5", "5.5", "6", "6.5", "7", "7.5", "8", "8.5", "9", "9.5", "10", "10.5", "11", "11.5", "12", "13", "14"];
const WAIST_SIZES = ["26", "28", "29", "30", "31", "32", "33", "34", "36", "38", "40", "42"];
const OTHER_SIZES = ["S/M", "L/XL", "One Size"];
const COLOR_FILTERS = ["black", "white", "gray", "grey", "blue", "navy", "green", "army", "brown", "tan", "cream", "red", "purple", "yellow", "pink", "camo"];
// Keep older price-band links working.
const PRICE_BANDS: Array<{ value: string; label: string; min?: number; max?: number }> = [
  { value: "0-50", label: "Under $50", max: 50 },
  { value: "50-100", label: "$50 to $100", min: 50, max: 100 },
  { value: "100-200", label: "$100 to $200", min: 100, max: 200 },
  { value: "200-", label: "$200 and up", min: 200 },
];
const pick = (value: string | undefined, allowed: string[]) => (value && allowed.includes(value) ? value : undefined);

function pageHref(slug: string, params: Params, page: number) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (key !== "page" && value) search.set(key, value);
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return `/brands/${slug}${query ? `?${query}` : ""}`;
}

function instagramLabel(url: string | null) {
  if (!url) return null;
  try {
    const handle = new URL(url).pathname.split("/").filter(Boolean)[0];
    return handle ? `@${handle}` : "Instagram";
  } catch {
    return "Instagram";
  }
}

export const revalidate = 3600;

export default async function BrandPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Params> }) {
  const { slug } = await params;
  const filters = await searchParams;
  const brand = (await getBrandDirectory()).find((entry) => entry.slug === slug);
  if (!brand || (await getNotForSaleBrandSlugs()).has(slug)) notFound();

  const requestedPage = Math.max(1, Math.floor(Number(filters.page) || 1));
  const size = pick(filters.size, [...CLOTHING_SIZES, ...SHOE_SIZES, ...WAIST_SIZES, ...OTHER_SIZES]);
  const color = pick(filters.color, COLOR_FILTERS);
  const band = PRICE_BANDS.find((entry) => entry.value === filters.price);
  const min = parsePrice(filters.min) ?? band?.min;
  const max = parsePrice(filters.max) ?? band?.max;
  const onSale = filters.sale === "1";
  const catalog = await getCatalogPage({ brand: slug, page: requestedPage, availability: filters.availability, sort: filters.sort, size, color, min, max, sale: onSale });
  const products = catalog?.products ?? [];
  const total = catalog?.total ?? 0;
  const currentPage = catalog?.page ?? requestedPage;
  const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));

  return (
    <main>
      <Header />
      <div className="shell">
        <section className={styles.hero}>
          <div className={styles.identity}>
            <div className={styles.logo}>{brand.logoUrl ? <CatalogImage src={brand.logoUrl} widthHint={720} fallback={<strong>{brand.name}</strong>} alt={brand.name} width={420} height={140} sizes="(max-width: 840px) 70vw, 360px" style={brand.logoInvert ? { filter: "invert(1)" } : undefined} /> : <strong>{brand.name}</strong>}</div>
            <div><p className="eyebrow"><Link href="/brands">All brands</Link></p><h1>{brand.name}</h1><p>{total.toLocaleString()} {total === 1 ? "item" : "items"}</p></div>
          </div>
          <div className={styles.links}>
            {brand.instagramUrl ? <a href={brand.instagramUrl} target="_blank" rel="noreferrer">{instagramLabel(brand.instagramUrl)} ↗</a> : null}
          </div>
        </section>

        <section className={styles.catalog}>
          <div className={styles.catalogHead}><div><h2>All products</h2></div><p className="results">{total.toLocaleString()} {total === 1 ? "item" : "items"}</p></div>
          <form key={pageHref(slug, filters, 1)} className="filters" action={`/brands/${slug}`} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <select name="availability" aria-label="Availability" defaultValue={filters.availability ?? "in_stock"}><option value="in_stock">In stock</option><option value="all">Include sold out</option></select>
            <select name="size" aria-label="Size" defaultValue={size ?? ""}>
              <option value="">Any size</option>
              <optgroup label="Clothing">{CLOTHING_SIZES.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
              <optgroup label="Shoes">{SHOE_SIZES.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
              <optgroup label="Waist">{WAIST_SIZES.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
              <optgroup label="Other">{OTHER_SIZES.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
            </select>
            <select name="color" aria-label="Color" defaultValue={color ?? ""}>
              <option value="">Any color</option>
              {COLOR_FILTERS.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
            <input type="number" name="min" aria-label="Minimum price" placeholder="Min price" min="0" step="0.01" inputMode="decimal" defaultValue={min ?? ""} />
            <input type="number" name="max" aria-label="Maximum price" placeholder="Max price" min="0" step="0.01" inputMode="decimal" defaultValue={max ?? ""} />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 10, minHeight: 44, fontSize: 13, fontWeight: 600 }}><input type="checkbox" name="sale" value="1" defaultChecked={onSale} style={{ width: 20, height: 20, padding: 0, accentColor: "#101010" }} /> On sale</label>
            <select name="sort" aria-label="Sort by" defaultValue={filters.sort ?? ""}>
              <option value="">Relevance</option>
              <option value="best-sellers">Best sellers</option>
              <option value="newest">Newest</option>
              <option value="price-low">Price: low to high</option>
              <option value="price-high">Price: high to low</option>
            </select>
            <button type="submit">Apply</button>
            {(size || color || min !== undefined || max !== undefined || onSale || filters.availability === "all" || filters.sort) && (
              <Link href={`/brands/${slug}`} className="link-small" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44 }}>
                Clear filters
              </Link>
            )}
          </form>
          {products.length ? <div className="grid">{products.map((product, index) => <ProductCard key={product.id} product={product} position={(currentPage - 1) * CATALOG_PAGE_SIZE + index + 1} sourceComponent="brand_page" priority={index < 16} />)}</div> : <div className="empty"><p>No products match those filters.</p><Link className="link-small" href={`/brands/${slug}`}>Reset filters</Link></div>}
          {totalPages > 1 ? <nav className={styles.pagination} aria-label="Brand product pages">
            {currentPage > 1 ? <Link className="link-small" href={pageHref(slug, filters, currentPage - 1)}>← Previous</Link> : <span />}
            <span>Page {currentPage} of {totalPages}</span>
            {currentPage < totalPages ? <Link className="link-small" href={pageHref(slug, filters, currentPage + 1)}>Next →</Link> : <span />}
          </nav> : null}
        </section>
      </div>
      <Footer />
    </main>
  );
}
