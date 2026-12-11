import { supabaseRestPage } from "@/lib/supabase-rest";

// Key-based ("keyset") paging for the analytics reads (audit C1, found live on 2026-12-09).
//
// The analytics loaders used offset paging (Range headers) over site_events ordered by
// created_at. A deep page is slow because the database has to walk past every earlier
// row: on production, page 50 of a 90-day read (offset 49,000) took 25.8 s against the
// API's 8 s statement timeout, so the Audience tab (90 days of history) failed with
// "canceling statement due to statement timeout". Keyset paging asks for "rows older than
// the last one I saw" on (created_at, id), which is an index range scan at any depth, provided the cursor also bounds created_at (see keysetFilter).

export type KeysetCursor = { created_at: string; id: string };

/** Extra PostgREST filter selecting rows strictly after `cursor` in (created_at desc, id desc) order. */
export function keysetFilter(cursor: KeysetCursor | null): string {
  if (!cursor) return "";
  const at = encodeURIComponent(cursor.created_at);
  const id = encodeURIComponent(cursor.id);
  // The extra created_at.lte bound is what lets the database stop the index scan at the cursor. The OR alone is only a
  // row filter, so every page re-walked all newer rows (page 40 of a 7-day read took over 8 s and hit the statement timeout).
  return `&created_at=lte.${at}&or=(created_at.lt.${at},and(created_at.eq.${at},id.lt.${id}))`;
}

/** True for the database's "canceling statement due to statement timeout" (SQLSTATE 57014). */
export function isStatementTimeout(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /statement timeout|57014/i.test(message);
}

/**
 * Runs one page read and retries it when the database cancels it for the statement timeout.
 * On the small production server a single page occasionally stalls past the 8 s limit while the box is busy
 * (page medians are about 0.4 s); the next attempt normally succeeds, so one stalled page should not fail a
 * whole dashboard load. Any other error, and a third consecutive timeout, is thrown unchanged.
 */
export async function retryOnStatementTimeout<T>(run: () => Promise<T>, attempts = 3, delayMs = 400): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isStatementTimeout(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

/** Pulls pages until a short page or `maxItems`; `fetchPage` gets the cursor of the last row seen. */
export async function collectKeyset<T extends KeysetCursor>(fetchPage: (cursor: KeysetCursor | null) => Promise<T[]>, pageSize: number, maxItems?: number): Promise<T[]> {
  const all: T[] = [];
  let cursor: KeysetCursor | null = null;
  for (;;) {
    const page = await fetchPage(cursor);
    all.push(...page);
    if (maxItems && all.length >= maxItems) return all.slice(0, maxItems);
    if (page.length < pageSize) return all;
    const last = page[page.length - 1];
    cursor = { created_at: last.created_at, id: last.id };
  }
}

/**
 * Reads `path` (a `table?select=...&filters` string with no `order`) newest first in key-ordered pages.
 * `id` is added to the select for the cursor and removed from the rows returned.
 */
export async function supabaseRestKeyset<T>(path: string, pageSize = 1000, maxItems?: number, restOptions: { noStore?: boolean; revalidateSeconds?: number; tags?: string[] } = {}): Promise<T[]> {
  const withId = path.replace("select=", "select=id,");
  const rows = await collectKeyset<KeysetCursor & Record<string, unknown>>(async (cursor) => {
    const { data } = await retryOnStatementTimeout(() => supabaseRestPage<KeysetCursor & Record<string, unknown>>(`${withId}&order=created_at.desc,id.desc${keysetFilter(cursor)}`, { from: 0, to: pageSize - 1 }, { ...restOptions, count: false }));
    return data;
  }, pageSize, maxItems);
  for (const row of rows) delete (row as Record<string, unknown>).id;
  return rows as unknown as T[];
}