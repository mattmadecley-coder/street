// One computed result shared by several readers (audit B3): reuse it while it is fresh, recompute when it is
// old, and if a recompute fails fall back to the last good result (flagged stale) instead of failing or
// returning an empty value that looks like "nothing wrong".

export type Shared<T> = { value: T; asOfMs: number; stale: boolean };

export function createSharedResult<T>(ttlMs: number, compute: () => Promise<T>, now: () => number = Date.now) {
  let last: { at: number; value: T } | null = null;

  async function refresh(override?: () => Promise<T>): Promise<T> {
    const value = await (override ?? compute)();
    last = { at: now(), value };
    return value;
  }

  return {
    /** Fresh result: always computes (used by pages that must show live data) and updates the shared copy. */
    refresh,
    /** Shared result, recomputed only when older than ttlMs. */
    async get(): Promise<Shared<T>> {
      if (last && now() - last.at < ttlMs) return { value: last.value, asOfMs: last.at, stale: false };
      try {
        const value = await refresh();
        return { value, asOfMs: last?.at ?? now(), stale: false };
      } catch (error) {
        if (last) return { value: last.value, asOfMs: last.at, stale: true };
        throw error;
      }
    },
    /** Forget the shared copy (after an acknowledge, snooze or settings change). */
    reset() {
      last = null;
    },
  };
}
