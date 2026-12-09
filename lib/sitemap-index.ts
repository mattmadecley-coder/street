// Shared by app/sitemap.ts (the numbered product sitemaps) and app/sitemap.xml/route.ts (the index that
// robots.txt points at), so the index can never list a different number of files than the app serves.

/** Product URLs per numbered sitemap file (Google's own limit is 50,000 per file). */
export const PRODUCTS_PER_SITEMAP = 10000;

/** How many numbered sitemap files exist for this many products. Always at least one (it carries the static and brand pages). */
export function sitemapPageCount(productCount: number): number {
  return Math.max(1, Math.ceil(productCount / PRODUCTS_PER_SITEMAP));
}

/**
 * The number of the sitemap file being asked for. Next.js 16 hands app/sitemap.ts `{ id }` as a Promise of a
 * string ("0", "1", ...); reading it as a plain number made every numbered file come out empty.
 */
export async function resolveSitemapId(raw: unknown): Promise<number> {
  const value = await raw;
  const id = typeof value === "number" ? value : Number(String(value ?? "0"));
  return Number.isInteger(id) && id >= 0 ? id : 0;
}

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** A standard sitemap index (sitemaps.org) pointing at /sitemap/0.xml ... /sitemap/N-1.xml. */
export function sitemapIndexXml(siteUrl: string, pageCount: number, lastModified?: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  const entries = Array.from({ length: Math.max(1, pageCount) }, (_, id) =>
    `  <sitemap>\n    <loc>${escapeXml(`${base}/sitemap/${id}.xml`)}</loc>${lastModified ? `\n    <lastmod>${escapeXml(lastModified)}</lastmod>` : ""}\n  </sitemap>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</sitemapindex>\n`;
}
