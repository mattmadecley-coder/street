import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";

/**
 * Lets the request gate answer "is this a real brand?" before the brand page starts to stream. The brand
 * page reads its filters from the URL, so it streams, and a page that has started streaming has already
 * said "200": an unknown address then looked like a working (empty) page to Google. Answering here gives
 * a true 404. If the list cannot be read the request is let through, so a database hiccup never hides a real brand.
 */
const TTL_MS = 5 * 60_000;
let cache: { at: number; slugs: Set<string> } | null = null;

/** "/brands/some-brand" gives "some-brand". Anything else (the directory, the apply page, deeper paths) gives null. */
export function brandSlugFromPath(pathname: string): string | null {
  const match = /^\/brands\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return slug === "apply" ? null : slug;
}

export async function knownBrandSlugs(now = Date.now()): Promise<Set<string> | null> {
  if (cache && now - cache.at < TTL_MS) return cache.slugs;
  if (!hasSupabaseCatalog()) return null;
  try {
    const rows = await supabaseRest<Array<{ slug: string }>>("brands?select=slug&is_active=eq.true&limit=2000", { noStore: true });
    cache = { at: now, slugs: new Set(rows.map((row) => row.slug)) };
    return cache.slugs;
  } catch (error) {
    console.error("Street brand list read failed", error);
    return cache?.slugs ?? null;
  }
}

/** True only when the list was read and the slug is not on it. */
export async function isUnknownBrand(slug: string): Promise<boolean> {
  const slugs = await knownBrandSlugs();
  return slugs !== null && !slugs.has(slug);
}

export function clearBrandSlugCache() {
  cache = null;
}