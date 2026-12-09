// Test stand-in for lib/source-import.ts (see tests/alias-hooks.mjs): the feed is whatever the test sets.
export type ImportedVariant = Record<string, any>;
export type ImportedProduct = Record<string, any>;
let feed: (() => Promise<ImportedProduct[]> | ImportedProduct[]) | null = null;
export function __setFeed(next: (() => Promise<ImportedProduct[]> | ImportedProduct[]) | null) { feed = next; }
export async function importBrandCatalog(): Promise<ImportedProduct[]> {
  if (!feed) throw new Error("fake source-import: no feed set");
  return feed();
}
