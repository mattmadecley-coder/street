import { getAllProductSitemapEntries } from "@/lib/catalog-store";
import { sitemapIndexXml, sitemapPageCount } from "@/lib/sitemap-index";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

// Same ISR window as app/sitemap.ts, so the index and the numbered files change together.
export const revalidate = 3600;

/**
 * robots.txt advertises /sitemap.xml, but app/sitemap.ts is split into numbered files by
 * generateSitemaps() and Next.js serves those at /sitemap/0.xml, /sitemap/1.xml, ... with no file
 * at /sitemap.xml. This is the standard sitemap index that ties them together.
 */
export async function GET() {
  let pageCount = 1;
  try {
    pageCount = sitemapPageCount((await getAllProductSitemapEntries()).length);
  } catch {
    // If the catalog can't be read right now, still point at the first file (it always exists).
  }
  return new Response(sitemapIndexXml(siteUrl, pageCount, new Date().toISOString()), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
