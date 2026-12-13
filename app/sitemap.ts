import type { MetadataRoute } from "next";
import { getAllProductSitemapEntries, getBrandDirectory, getNotForSaleBrandSlugs } from "@/lib/catalog-store";
import { PRODUCTS_PER_SITEMAP, resolveSitemapId, sitemapPageCount } from "@/lib/sitemap-index";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

// Keep this in step with the ISR window on catalog/product pages so the
// sitemap doesn't drift far from what's actually indexable.
export const revalidate = 3600;

// Google's per-sitemap limit is 50k URLs. This used to be a single file
// hard-capped at 5,000 product URLs "for now instead of needing
// generateSitemaps()" -- but the catalog is already ~10k products (see
// lib/catalog-store.ts), so that cap was silently leaving roughly half the
// catalog out of the sitemap entirely. A product Google never learns a URL
// for from the sitemap, and that isn't linked from a crawled page either,
// effectively can't be indexed. Paginating via generateSitemaps() below
// removes the cap instead of just raising it, so this doesn't quietly
// regress again as the catalog keeps growing.
export async function generateSitemaps() {
  const products = await getAllProductSitemapEntries();
  const pageCount = sitemapPageCount(products.length);
  return Array.from({ length: pageCount }, (_, id) => ({ id }));
}

export default async function sitemap(props: { id?: Promise<string> | string | number } = {}): Promise<MetadataRoute.Sitemap> {
  const id = await resolveSitemapId(props?.id);
  const products = await getAllProductSitemapEntries();
  const start = id * PRODUCTS_PER_SITEMAP;
  const productRoutes: MetadataRoute.Sitemap = products.slice(start, start + PRODUCTS_PER_SITEMAP).map((product) => ({
    url: `${siteUrl}/products/${product.slug}`,
    lastModified: product.lastSyncedAt,
    changeFrequency: "daily",
    priority: 0.7,
  }));

  // Static and brand routes only need to appear once — keep them on the
  // first sitemap file rather than repeating (or dropping) them per page.
  if (id !== 0) return productRoutes;

  const { shopCategories } = await import("@/lib/shop-categories");
  const staticRoutes: MetadataRoute.Sitemap = [
    ...shopCategories.map(({ slug }) => ({ url: `${siteUrl}/shop/${slug}`, changeFrequency: "daily" as const, priority: 0.8 })),
    { url: `${siteUrl}/`, changeFrequency: "daily", priority: 1 },
    { url: `${siteUrl}/catalog`, changeFrequency: "hourly", priority: 0.9 },
    { url: `${siteUrl}/brands`, changeFrequency: "daily", priority: 0.6 },
    { url: `${siteUrl}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${siteUrl}/terms`, changeFrequency: "yearly", priority: 0.2 },
  ];

  // Every brand with at least one live product gets a filtered-catalog URL
  // — a brand still importing (or one Street can't scrape yet) has nothing
  // to index, so it's left out rather than pointing crawlers at an empty
  // page.
  const [brands, notForSale] = await Promise.all([getBrandDirectory(), getNotForSaleBrandSlugs()]);
  const brandRoutes: MetadataRoute.Sitemap = brands
    .filter((brand) => brand.productCount > 0 && !notForSale.has(brand.slug))
    .map((brand) => ({
      url: `${siteUrl}/brands/${brand.slug}`,
      changeFrequency: "daily",
      priority: 0.5,
    }));

  return [...staticRoutes, ...brandRoutes, ...productRoutes];
}
