import type { MetadataRoute } from "next";
import { getAllProductSitemapEntries, getBrandDirectory } from "@/lib/catalog-store";
import { listCollections } from "@/lib/collections-store";
import { getSeoLandingPages } from "@/lib/seo-landing-pages";
import { resolveSitemapId } from "@/lib/sitemap-index";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://streetdotcom.com";

// Keep this in step with the ISR window on catalog/product pages so the
// sitemap doesn't drift far from what's actually indexable.
export const revalidate = 3600;

// Google's per-sitemap limit is 50k URLs. Paginate product URLs so the sitemap
// keeps covering the complete catalog as it grows.
const PRODUCTS_PER_SITEMAP = 10000;

export async function generateSitemaps() {
  const products = await getAllProductSitemapEntries();
  const pageCount = Math.max(1, Math.ceil(products.length / PRODUCTS_PER_SITEMAP));
  return Array.from({ length: pageCount }, (_, id) => ({ id }));
}

export default async function sitemap({ id = 0 }: { id?: number | Promise<string> } = {}): Promise<MetadataRoute.Sitemap> {
  const products = await getAllProductSitemapEntries();
  const sitemapId = await resolveSitemapId(id);
  const start = sitemapId * PRODUCTS_PER_SITEMAP;
  const productRoutes: MetadataRoute.Sitemap = products.slice(start, start + PRODUCTS_PER_SITEMAP).map((product) => ({
    url: `${siteUrl}/products/${product.slug}`,
    lastModified: product.lastSyncedAt,
    changeFrequency: "daily",
    priority: 0.7,
  }));

  // Static, collection and brand routes only need to appear once.
  if (sitemapId !== 0) return productRoutes;

  const staticRoutes: MetadataRoute.Sitemap = [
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
  const brands = await getBrandDirectory();
  const brandRoutes: MetadataRoute.Sitemap = brands
    .filter((brand) => brand.productCount > 0)
    .map((brand) => ({
      url: `${siteUrl}/brands/${brand.slug}`,
      changeFrequency: "daily",
      priority: 0.5,
    }));

  const [seoPages, collections] = await Promise.all([getSeoLandingPages(), listCollections()]);

  const seoRoutes: MetadataRoute.Sitemap = seoPages.map((page) => ({
    url: `${siteUrl}/collections/${page.slug}`,
    changeFrequency: "daily",
    priority: 0.6,
  }));

  const editorialRoutes: MetadataRoute.Sitemap = collections
    .filter((collection) => collection.isActive && collection.productCount > 0)
    .map((collection) => ({
      url: `${siteUrl}/collections/${collection.slug}`,
      changeFrequency: "weekly",
      priority: 0.5,
    }));

  return [...staticRoutes, ...brandRoutes, ...editorialRoutes, ...seoRoutes, ...productRoutes];
}

