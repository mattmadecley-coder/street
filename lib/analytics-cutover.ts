/**
 * The production checkout fix was verified healthy at this instant. Before
 * it, shoppers could reach checkout but the Delivery and Stripe payment fields
 * could be blank, so checkout and purchase rates from that period are not a
 * reliable baseline. Keep this boundary explicit instead of inferring it from
 * event types: both periods recorded page views and cart activity.
 */
export const CHECKOUT_ROLLOUT_AT = "2026-12-15T19:25:00.000Z";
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
