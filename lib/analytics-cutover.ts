/**
 * The production rollout completed at this instant. Before it, Street sent
 * shoppers to brand checkouts; after it, Street's own checkout was live.
 *
 * Keep this boundary explicit instead of inferring it from event types: both
 * storefronts recorded page views and cart activity, while only the newer
 * storefront recorded Street checkout starts.
 */
export const CHECKOUT_ROLLOUT_AT = "2026-12-14T22:06:00.000Z";
export const CHECKOUT_ROLLOUT_AT_MS = Date.parse(CHECKOUT_ROLLOUT_AT);

export type CheckoutPhaseKey = "before" | "after";

export type CheckoutPhaseWindow = {
  key: CheckoutPhaseKey;
  startMs: number;
  endMs: number;
};

/** Return the non-empty portions of a range on either side of the rollout. */
export function checkoutPhaseWindows(startMs: number, endMs: number): CheckoutPhaseWindow[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
  const windows: CheckoutPhaseWindow[] = [];
  const beforeEnd = Math.min(endMs, CHECKOUT_ROLLOUT_AT_MS);
  if (startMs < beforeEnd) windows.push({ key: "before", startMs, endMs: beforeEnd });
  const afterStart = Math.max(startMs, CHECKOUT_ROLLOUT_AT_MS);
  if (afterStart < endMs) windows.push({ key: "after", startMs: afterStart, endMs });
  return windows;
}

export function crossesCheckoutRollout(startMs: number, endMs: number): boolean {
  return checkoutPhaseWindows(startMs, endMs).length === 2;
}
