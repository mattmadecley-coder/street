/** Applies a verified Stripe event to the orders tables. Idempotent: every update is guarded by the order's current status. */
export type PatchDb = { patch: (path: string, body: Record<string, unknown>) => Promise<unknown[]> };

type CheckoutSession = {
  client_reference_id?: string | null;
  payment_status?: string;
  payment_intent?: string | null;
  amount_total?: number | null;
  livemode?: boolean;
  total_details?: { amount_tax?: number | null } | null;
};
export type StripeEvent = { id: string; type: string; data: { object: CheckoutSession } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleStripeEvent(event: StripeEvent, db: PatchDb, nowIso: () => string = () => new Date().toISOString()): Promise<"paid" | "cancelled" | "ignored"> {
  const session = event.data?.object;
  const orderId = session?.client_reference_id ?? "";
  if (!session || !UUID.test(orderId)) return "ignored";

  if ((event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") && session.payment_status === "paid") {
    const updated = await db.patch(`orders?id=eq.${orderId}&status=eq.pending`, {
      status: "paid",
      paid_at: nowIso(),
      stripe_payment_intent_id: typeof session.payment_intent === "string" ? session.payment_intent : null,
      total_cents: session.amount_total ?? null,
      tax_cents: session.total_details?.amount_tax ?? null,
      stripe_livemode: Boolean(session.livemode),
    });
    // Queue the brand orders only the first time the order flips to paid (a replayed event updates nothing).
    if (updated.length) await db.patch(`brand_orders?order_id=eq.${orderId}&status=eq.awaiting_payment`, { status: "queued" });
    return "paid";
  }
  if (event.type === "checkout.session.expired") {
    await db.patch(`orders?id=eq.${orderId}&status=eq.pending`, { status: "cancelled" });
    await db.patch(`brand_orders?order_id=eq.${orderId}&status=eq.awaiting_payment`, { status: "cancelled" });
    return "cancelled";
  }
  return "ignored";
}
