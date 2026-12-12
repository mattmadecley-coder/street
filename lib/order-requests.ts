import { supabaseRest } from "@/lib/supabase-rest";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { refundOrder } from "@/lib/payments";
import { getBrandOrders, getOrderItems, recordOrderEvent, type BrandOrderRow, type OrderRow } from "@/lib/orders";
import { sendOrderEmail, siteUrl } from "@/lib/order-emails";

/**
 * Shopper requests to cancel or return. Cancelling before anything was bought from the brand is instant and
 * refunds in full. Once the brand has the order, or for a return, a person decides (the request lands in the
 * admin) and Street absorbs the cost when a brand will not cancel.
 */
export type RequestKind = "cancel" | "return";

export type RequestDecision =
  | { allowed: true; mode: "instant_cancel" | "manual" }
  | { allowed: false; message: string };

const DAY_MS = 24 * 3600_000;

export function evaluateRequest(order: Pick<OrderRow, "status" | "fulfillment_status" | "paid_at">, brandOrders: Array<Pick<BrandOrderRow, "status" | "shipped_at" | "delivered_at">>, kind: RequestKind, returnDays: number, nowMs = Date.now(), alreadyOpen = false): RequestDecision {
  if (order.status !== "paid") return { allowed: false, message: "This order has not been paid, so there is nothing to change." };
  if (alreadyOpen) return { allowed: false, message: "We already have a request for this order. We will reply by email." };
  if (order.fulfillment_status === "cancelled" || order.fulfillment_status === "returned") return { allowed: false, message: "This order was already cancelled or returned." };
  const anyShipped = brandOrders.some((b) => b.status === "shipped" || b.status === "delivered");
  if (kind === "cancel") {
    if (anyShipped) return { allowed: false, message: "This order has already shipped, so it cannot be cancelled. You can return it once it arrives." };
    const allQueued = brandOrders.length > 0 && brandOrders.every((b) => b.status === "queued");
    return { allowed: true, mode: allQueued ? "instant_cancel" : "manual" };
  }
  if (!anyShipped) return { allowed: false, message: "This order has not shipped yet. You can cancel it instead." };
  const delivered = brandOrders.map((b) => b.delivered_at ?? b.shipped_at).filter(Boolean).map((d) => Date.parse(d as string));
  const clockStart = delivered.length ? Math.max(...delivered) : order.paid_at ? Date.parse(order.paid_at) : nowMs;
  if (nowMs - clockStart > returnDays * DAY_MS) return { allowed: false, message: `Returns are open for ${returnDays} days after delivery. This order is past that.` };
  return { allowed: true, mode: "manual" };
}

async function releaseClaim(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await supabaseRest(`brand_orders?id=in.(${ids.join(",")})`, { method: "PATCH", body: { status: "queued" }, prefer: "return=minimal", noStore: true }).catch(() => undefined);
}

export type RequestOutcome = { ok: true; instant: boolean; message: string } | { ok: false; message: string };

export async function submitOrderRequest(order: OrderRow, kind: RequestKind, reason: string): Promise<RequestOutcome> {
  const settings = await getCommerceSettings();
  const [brandOrders, open, items] = await Promise.all([
    getBrandOrders(order.id),
    supabaseRest<Array<{ id: string }>>(`order_requests?order_id=eq.${order.id}&kind=eq.${kind}&status=eq.requested&select=id&limit=1`, { noStore: true }),
    getOrderItems(order.id),
  ]);
  const decision = evaluateRequest(order, brandOrders, kind, settings.returnDays, Date.now(), open.length > 0);
  if (!decision.allowed) return { ok: false, message: decision.message };
  const cleanReason = reason.replace(/\s+/g, " ").trim().slice(0, 500);
  const ctx = { order, items, brandOrders, siteUrl: siteUrl(), supportEmail: settings.supportEmail, returnDays: settings.returnDays };

  let mode = decision.mode;
  let claimedIds: string[] = [];
  if (mode === "instant_cancel") {
    // Take the brand orders first, and only those still waiting. If a person started buying one in the meantime
    // this takes fewer than all of them, and the request goes to a person instead of refunding an order in progress.
    const claimed = await supabaseRest<Array<{ id: string }>>(`brand_orders?order_id=eq.${order.id}&status=eq.queued`, { method: "PATCH", body: { status: "cancelled" }, noStore: true });
    claimedIds = claimed.map((row) => row.id);
    if (claimedIds.length !== brandOrders.length) {
      await releaseClaim(claimedIds);
      claimedIds = [];
      mode = "manual";
    }
  }

  if (mode === "instant_cancel") {
    const refund = await refundOrder({ orderId: order.id, amountCents: order.total_cents ?? 0, reason: "Cancelled by buyer before it was ordered", actor: "buyer", key: "cancel" });
    if (!refund.ok) {
      await releaseClaim(claimedIds);
      return { ok: false, message: "We could not refund this order automatically. Please contact us." };
    }
    await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { fulfillment_status: "cancelled" }, prefer: "return=minimal", noStore: true });
    await supabaseRest("order_requests", { method: "POST", body: { order_id: order.id, kind, status: "completed", reason: cleanReason || null, resolved_at: new Date().toISOString(), resolved_by: "buyer", resolution_note: "Cancelled before it was ordered from the brand" }, prefer: "return=minimal", noStore: true });
    await recordOrderEvent(order.id, "cancelled_by_buyer", { reason: cleanReason, refundCents: refund.refundCents }, "buyer");
    await sendOrderEmail("cancelled", { ...ctx, refundCents: refund.refundCents });
    return { ok: true, instant: true, message: "Your order is cancelled and your money is on its way back to you." };
  }

  await supabaseRest("order_requests", { method: "POST", body: { order_id: order.id, kind, status: "requested", reason: cleanReason || null }, prefer: "return=minimal", noStore: true });
  await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { fulfillment_status: kind === "return" ? "return_requested" : "needs_attention" }, prefer: "return=minimal", noStore: true });
  await recordOrderEvent(order.id, kind === "cancel" ? "cancel_requested" : "return_requested", { reason: cleanReason }, "buyer");
  await sendOrderEmail("request_received", ctx, { idempotencyKey: `order-${order.id}-request-${kind}-${Date.now().toString(36)}` });
  return { ok: true, instant: false, message: kind === "cancel" ? "We got your request and will cancel it with the brand. We will email you." : "We got your return request and will email you the next steps." };
}
