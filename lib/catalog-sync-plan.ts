/**
 * Planning helpers for syncSingleBrand (see lib/catalog-store.ts).
 *
 * The old sync deactivated every product of a brand first and then switched
 * the current ones back on in many separate requests. A crash in between left
 * the brand hidden, and a partial feed (20 of 500 products) silently hid the
 * other 480. The sync now (1) works out up front which products on file the
 * feed no longer contains, (2) refuses to continue when that is a large share
 * of the brand, and (3) deactivates only those products, last.
 */

/** Stop when more than this many products would be removed AND they are more than this share of the brand's active products. */
export const LARGE_REMOVAL_MIN_COUNT = 10;
export const LARGE_REMOVAL_MAX_SHARE = 0.3;

export type SyncRemovalRow = { id: string; is_active: boolean };

export type RemovalPlan = {
  /** Active products on file that this feed no longer contains. */
  removeIds: string[];
  activeBefore: number;
  /** True when the removal is large enough to need an explicit approval. */
  needsApproval: boolean;
};

/**
 * existing: every product row on file for the brand.
 * seenIds: ids of rows the feed still contains (matched by external id, or
 * relinked by handle). Everything else that is active is a removal candidate.
 */
export function planRemovals(existing: SyncRemovalRow[], seenIds: Set<string>): RemovalPlan {
  const active = existing.filter((row) => row.is_active);
  const removeIds = active.filter((row) => !seenIds.has(row.id)).map((row) => row.id);
  const needsApproval = removeIds.length > LARGE_REMOVAL_MIN_COUNT && removeIds.length > active.length * LARGE_REMOVAL_MAX_SHARE;
  return { removeIds, activeBefore: active.length, needsApproval };
}

export function largeRemovalMessage(plan: RemovalPlan, fetched: number): string {
  const percent = plan.activeBefore ? Math.round((plan.removeIds.length / plan.activeBefore) * 100) : 0;
  return `Large removal stopped: this sync would remove ${plan.removeIds.length} of ${plan.activeBefore} live products (${percent}%) because the source returned only ${fetched}. Nothing was changed. If the source really dropped them, run Sync now again and approve the large removal.`;
}

export const LARGE_REMOVAL_ERROR_PREFIX = "Large removal stopped:";

export function chunkIds<T>(ids: T[], size = 100): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}
