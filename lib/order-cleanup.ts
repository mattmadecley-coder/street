import { supabaseRest } from "@/lib/supabase-rest";
import { cancelUnpaidOrder } from "@/lib/orders";
import { retrievePaymentIntent, settlePayment, stripeConfigured } from "@/lib/payments";
import { stripePost } from "@/lib/stripe-api";

/** An order that is still unpaid after this long is treated as abandoned. */
export const ABANDONED_AFTER_HOURS = 24;

/** True when an unpaid order was placed long enough ago to give up on. */
export function isAbandoned(placedAt: string | null | undefined, now: number, hours = ABANDONED_AFTER_HOURS): boolean {
  if (!placedAt) return false;
  const placed = Date.parse(placedAt);
  return Number.isFinite(placed) && now - placed >= hours * 3_600_000;
}

export type CleanupResult = { checked: number; cancelled: number; recovered: number; skipped: number; failed: number };

/**
 * Tidies up checkouts that were started and never paid. For each one it asks Stripe first:
 * a payment that actually went through is recorded (a late or missed webhook), a payment still
 * processing is left alone, and anything else is cancelled at Stripe and in the order list.
 */
export async function cleanupAbandonedOrders({ now = Date.now(), hours = ABANDONED_AFTER_HOURS, limit = 40 }: { now?: number; hours?: number; limit?: number } = {}): Promise<CleanupResult> {
  const result: CleanupResult = { checked: 0, cancelled: 0, recovered: 0, skipped: 0, failed: 0 };
  const cutoff = new Date(now - hours * 3_600_000).toISOString();
  const rows = await supabaseRest<Array<{ id: string; placed_at: string | null; stripe_payment_intent_id: string | null }>>(
    `orders?status=eq.pending&placed_at=lt.${encodeURIComponent(cutoff)}&select=id,placed_at,stripe_payment_intent_id&order=placed_at.asc&limit=${limit}`,
    { noStore: true },
  );

  for (const row of rows) {
    result.checked += 1;
    try {
      const paymentIntentId = row.stripe_payment_intent_id;
      if (paymentIntentId && stripeConfigured()) {
        const intent = await retrievePaymentIntent(paymentIntentId);
        if (intent.status === "succeeded") {
          await settlePayment(paymentIntentId, intent);
          result.recovered += 1;
          continue;
        }
        if (intent.status === "processing") {
          result.skipped += 1;
          continue;
        }
        if (intent.status !== "canceled") await stripePost(`payment_intents/${paymentIntentId}/cancel`, {}, `abandon-${row.id}`);
      }
      if (await cancelUnpaidOrder(row.id, "Abandoned: not paid within 24 hours")) result.cancelled += 1;
      else result.skipped += 1;
    } catch (error) {
      // Leave it pending; the next run tries again.
      result.failed += 1;
      console.error("Abandoned order cleanup failed for one order", error);
    }
  }
  return result;
}
