import { canManageOrderFulfillment } from "@/lib/order-mode";
import { supabaseRest } from "@/lib/supabase-rest";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { refundOrder } from "@/lib/payments";
import { sendOrderEmail, siteUrl } from "@/lib/order-emails";
import { getBrandOrders, getOrderById, getOrderItems, recordOrderEvent, type BrandOrderRow, type OrderRow } from "@/lib/orders";

/**
 * What the person running the store does with a paid order: buy it from the brand, enter the tracking,
 * cancel and refund, handle return requests. Each step claims its row with a status filter in the update
 * itself ("only if it is still queued"), so two people clicking at once, or a shopper cancelling at the same
 * moment, can never both win. Every step writes to the order's timeline.
 */
export type ActionResult = { ok: true; message: string } | { ok: false; message: string };
const fail = (message: string): ActionResult => ({ ok: false, message });
const done = (message: string): ActionResult => ({ ok: true, message });
const NONLIVE = "This is not a verified live order. Fulfillment actions are disabled here.";

/** Order states the brand-order steps must never change on their own. */
const LOCKED = new Set(["awaiting_payment", "cancelled", "returned", "return_requested"]);

/** The order's overall step, worked out from its brand orders. Pure. */
export function deriveFulfillment(brandStatuses: string[], current: string, unlock = false): string {
  if (!unlock && LOCKED.has(current)) return current;
  if (unlock && (current === "awaiting_payment" || current === "cancelled" || current === "returned")) return current;
  const live = brandStatuses.filter((status) => status !== "cancelled" && status !== "awaiting_payment");
  if (!live.length) return current;
  if (live.includes("needs_attention")) return "needs_attention";
  if (live.every((status) => status === "delivered")) return "delivered";
  if (live.every((status) => status === "shipped" || status === "delivered")) return "shipped";
  if (live.every((status) => status === "queued")) return "queued";
  if (live.every((status) => status === "placed" || status === "shipped" || status === "delivered")) return "placed";
  return "partially_placed";
}

export async function syncOrderFulfillment(orderId: string, unlock = false): Promise<string | null> {
  const order = await getOrderById(orderId);
  if (!order) return null;
  if (!canManageOrderFulfillment(order)) return order.fulfillment_status;
  const brandOrders = await getBrandOrders(orderId);
  const next = deriveFulfillment(brandOrders.map((b) => b.status), order.fulfillment_status, unlock);
  if (next !== order.fulfillment_status) {
    await supabaseRest(`orders?id=eq.${orderId}`, { method: "PATCH", body: { fulfillment_status: next }, prefer: "return=minimal", noStore: true });
  }
  return next;
}

async function getBrandOrder(id: string): Promise<BrandOrderRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await supabaseRest<BrandOrderRow[]>(`brand_orders?id=eq.${id}&select=*&limit=1`, { noStore: true });
  return rows[0] ?? null;
}

async function claim(id: string, from: string[], patch: Record<string, unknown>): Promise<BrandOrderRow | null> {
  const rows = await supabaseRest<BrandOrderRow[]>(`brand_orders?id=eq.${id}&status=in.(${from.join(",")})`, { method: "PATCH", body: patch, noStore: true });
  return rows[0] ?? null;
}

const cleanText = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export function cleanUrl(value: unknown): string | null {
  const raw = cleanText(value, 500);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "12.50" or "$12.50" to 1250. Null when empty or not a sensible amount. */
export function parseMoneyToCents(value: unknown): number | null {
  const raw = cleanText(value, 20).replace(/[$,\s]/g, "");
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const cents = Math.round(Number(raw) * 100);
  return Number.isSafeInteger(cents) && cents <= 100_000_000 ? cents : null;
}

async function paidOrderFor(brandOrder: BrandOrderRow): Promise<OrderRow | null> {
  const order = await getOrderById(brandOrder.order_id);
  return order && order.status === "paid" && canManageOrderFulfillment(order) ? order : null;
}

async function emailContext(order: OrderRow) {
  const [settings, items, brandOrders] = await Promise.all([getCommerceSettings(), getOrderItems(order.id), getBrandOrders(order.id)]);
  return { order, items, brandOrders, siteUrl: siteUrl(), supportEmail: settings.supportEmail, returnDays: settings.returnDays };
}

export async function markBrandOrderPlaced(input: { brandOrderId: string; brandOrderNumber?: unknown; actualCostCents: number | null; actor: string }, nowIso = new Date().toISOString()): Promise<ActionResult> {
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  const order = await paidOrderFor(brandOrder);
  if (!order || order.fulfillment_status === "cancelled" || order.fulfillment_status === "returned") return fail("This order is cancelled, unpaid, or not eligible for fulfillment. Do not buy it.");
  const claimed = await claim(brandOrder.id, ["queued", "needs_attention"], {
    status: "placed",
    placed_at: nowIso,
    placed_by: input.actor.slice(0, 80),
    brand_order_number: cleanText(input.brandOrderNumber, 80) || null,
    actual_cost_cents: input.actualCostCents,
  });
  if (!claimed) return fail("This was already marked as bought, or it changed. Reload the page.");
  await syncOrderFulfillment(order.id);
  await recordOrderEvent(order.id, "brand_order_placed", { brand: brandOrder.brand_slug, brandOrderNumber: claimed.brand_order_number, actualCostCents: input.actualCostCents }, input.actor);
  return done(`Marked as bought from ${brandOrder.brand_slug}.`);
}

export async function saveBrandTracking(input: { brandOrderId: string; carrier?: unknown; trackingNumber?: unknown; trackingUrl?: unknown; actor: string }, nowIso = new Date().toISOString()): Promise<ActionResult> {
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  const order = await paidOrderFor(brandOrder);
  if (!order || order.fulfillment_status === "cancelled") return fail("This order is cancelled, unpaid, or not eligible for fulfillment.");
  const number = cleanText(input.trackingNumber, 120);
  const url = cleanUrl(input.trackingUrl);
  if (!number && !url) return fail("Enter a tracking number or a tracking link.");
  if (input.trackingUrl && !url) return fail("The tracking link must start with https://");
  const firstShip = brandOrder.status !== "shipped";
  const claimed = await claim(brandOrder.id, ["placed", "shipped"], {
    status: "shipped",
    shipped_at: brandOrder.shipped_at ?? nowIso,
    tracking_number: number || null,
    tracking_carrier: cleanText(input.carrier, 60) || null,
    tracking_url: url,
  });
  if (!claimed) return fail(brandOrder.status === "queued" || brandOrder.status === "needs_attention" ? "Mark it as bought first, then add the tracking." : "This one cannot take tracking right now.");
  await syncOrderFulfillment(order.id);
  await recordOrderEvent(order.id, firstShip ? "shipped" : "tracking_updated", { brand: brandOrder.brand_slug, trackingNumber: number, carrier: claimed.tracking_carrier }, input.actor);
  let emailNote = "";
  if (firstShip) {
    const ctx = await emailContext(order);
    const sent = await sendOrderEmail("shipped", { ...ctx, shipped: claimed }, { idempotencyKey: `order-${order.id}-shipped-${brandOrder.id}` });
    if (!sent.sent) {
      emailNote = sent.reason === "not_configured" ? " The shipping email was not sent because no email service is set up." : " The shipping email could not be sent.";
      await recordOrderEvent(order.id, "email_not_sent", { kind: "shipped", reason: sent.reason }, "system");
    }
  }
  return done(`Tracking saved.${emailNote}`);
}

export async function markBrandOrderDelivered(input: { brandOrderId: string; actor: string }, nowIso = new Date().toISOString()): Promise<ActionResult> {
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  if (!(await paidOrderFor(brandOrder))) return fail(NONLIVE);
  const claimed = await claim(brandOrder.id, ["shipped"], { status: "delivered", delivered_at: nowIso });
  if (!claimed) return fail("Only a shipped order can be marked delivered.");
  await syncOrderFulfillment(brandOrder.order_id);
  await recordOrderEvent(brandOrder.order_id, "delivered", { brand: brandOrder.brand_slug }, input.actor);
  return done("Marked as delivered. The return window starts now.");
}

export async function flagBrandOrder(input: { brandOrderId: string; note: unknown; actor: string }): Promise<ActionResult> {
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  if (!(await paidOrderFor(brandOrder))) return fail(NONLIVE);
  const note = cleanText(input.note, 500);
  if (!note) return fail("Say what is wrong so the next person knows.");
  const claimed = await claim(brandOrder.id, ["queued", "placed"], { status: "needs_attention", note });
  if (!claimed) return fail("This one cannot be flagged right now.");
  await syncOrderFulfillment(brandOrder.order_id);
  await recordOrderEvent(brandOrder.order_id, "flagged", { brand: brandOrder.brand_slug, note }, input.actor);
  return done("Flagged for attention.");
}

export async function clearBrandOrderFlag(input: { brandOrderId: string; actor: string }): Promise<ActionResult> {
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  if (!(await paidOrderFor(brandOrder))) return fail(NONLIVE);
  const claimed = await claim(brandOrder.id, ["needs_attention"], { status: brandOrder.placed_at ? "placed" : "queued", note: null });
  if (!claimed) return fail("It is not flagged any more.");
  await syncOrderFulfillment(brandOrder.order_id);
  await recordOrderEvent(brandOrder.order_id, "flag_cleared", { brand: brandOrder.brand_slug }, input.actor);
  return done("Flag cleared.");
}

async function totalRefundedCents(orderId: string): Promise<number> {
  const rows = await supabaseRest<Array<{ amount: string | number }>>(`order_refunds?order_id=eq.${orderId}&select=amount`, { noStore: true });
  return rows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
}

type Deps = { refund?: typeof refundOrder; email?: typeof sendOrderEmail };

async function resolveOpenRequests(orderId: string, kind: "cancel" | "return" | null, status: "completed" | "declined", actor: string, note: string): Promise<void> {
  const filter = `order_id=eq.${orderId}&status=eq.requested${kind ? `&kind=eq.${kind}` : ""}`;
  await supabaseRest(`order_requests?${filter}`, { method: "PATCH", body: { status, resolved_at: new Date().toISOString(), resolved_by: actor.slice(0, 80), resolution_note: note.slice(0, 300) || null }, prefer: "return=minimal", noStore: true });
}

/** Cancels a paid order that has not shipped and refunds what is left. Works even after the brand order was placed (Street then absorbs the brand's cost). */
export async function cancelPaidOrder(input: { orderId: string; reason: unknown; actor: string }, deps: Deps = {}): Promise<ActionResult> {
  const refund = deps.refund ?? refundOrder;
  const email = deps.email ?? sendOrderEmail;
  const order = await getOrderById(input.orderId);
  if (!order || order.status !== "paid") return fail("Only a paid order can be cancelled and refunded.");
  if (!canManageOrderFulfillment(order)) return fail(NONLIVE);
  if (order.fulfillment_status === "cancelled") return fail("This order is already cancelled.");
  const brandOrders = await getBrandOrders(order.id);
  if (brandOrders.some((b) => b.status === "shipped" || b.status === "delivered")) return fail("Part of this order has already shipped. Handle it as a return instead.");
  const reason = cleanText(input.reason, 300) || "Cancelled by Street";

  const claimedRows = await supabaseRest<Array<{ id: string; status: string }>>(`brand_orders?order_id=eq.${order.id}&status=in.(queued,placed,needs_attention)`, { method: "PATCH", body: { status: "cancelled" }, noStore: true });
  const remaining = (order.total_cents ?? 0) - (await totalRefundedCents(order.id));
  let refundedCents = 0;
  if (remaining > 0) {
    const result = await refund({ orderId: order.id, amountCents: remaining, reason, actor: input.actor, key: "cancel-all" });
    if (!result.ok) {
      // Put the brand orders back as they were so nothing is half-cancelled.
      const previous = new Map(brandOrders.map((b) => [b.id, b.status]));
      for (const row of claimedRows) {
        await supabaseRest(`brand_orders?id=eq.${row.id}`, { method: "PATCH", body: { status: previous.get(row.id) ?? "queued" }, prefer: "return=minimal", noStore: true }).catch(() => undefined);
      }
      return fail(result.message);
    }
    refundedCents = result.refundCents;
  }
  await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { fulfillment_status: "cancelled" }, prefer: "return=minimal", noStore: true });
  await resolveOpenRequests(order.id, "cancel", "completed", input.actor, reason);
  await recordOrderEvent(order.id, "cancelled", { reason, refundCents: refundedCents, brandOrdersCancelled: claimedRows.length }, input.actor);
  const placedNote = brandOrders.some((b) => b.status === "placed") ? " Some of it was already bought from the brand: ask the brand to cancel, or the cost is Street's." : "";
  const sent = await email("cancelled", { ...(await emailContext(order)), refundCents: refundedCents, message: reason === "Cancelled by Street" ? undefined : reason });
  const emailNote = sent.sent ? "" : " The cancellation email was not sent (no email service is set up).";
  return done(`Order cancelled and ${refundedCents ? `$${(refundedCents / 100).toFixed(2)} refunded` : "nothing left to refund"}.${placedNote}${emailNote}`);
}

/**
 * One brand's part of a paid order cannot be filled (sold out, price jumped, brand closed). Cancels just that part,
 * refunds exactly its items and delivery, and emails the buyer. The rest of the order carries on.
 */
export async function cancelBrandOrder(input: { brandOrderId: string; reason: unknown; actor: string }, deps: Deps = {}): Promise<ActionResult> {
  const refund = deps.refund ?? refundOrder;
  const email = deps.email ?? sendOrderEmail;
  const brandOrder = await getBrandOrder(input.brandOrderId);
  if (!brandOrder) return fail("We could not find that brand order.");
  const order = await paidOrderFor(brandOrder);
  if (!order) return fail("Only an eligible paid order can be changed.");
  const reason = cleanText(input.reason, 300) || "Sold out at the brand";
  const previous = brandOrder.status;
  const claimed = await claim(brandOrder.id, ["queued", "placed", "needs_attention"], { status: "cancelled", note: reason });
  if (!claimed) return fail("This part cannot be cancelled right now. It may have shipped or already been cancelled.");

  const remaining = (order.total_cents ?? 0) - (await totalRefundedCents(order.id));
  const amount = Math.min((brandOrder.brand_subtotal_cents ?? 0) + (brandOrder.brand_shipping_cents ?? 0), remaining);
  let refundedCents = 0;
  if (amount > 0) {
    const result = await refund({ orderId: order.id, amountCents: amount, reason, actor: input.actor, key: `brand-cancel-${brandOrder.id}` });
    if (!result.ok) {
      // Put it back as it was so nothing is half-cancelled.
      await supabaseRest(`brand_orders?id=eq.${brandOrder.id}`, { method: "PATCH", body: { status: previous, note: brandOrder.note ?? null }, prefer: "return=minimal", noStore: true }).catch(() => undefined);
      return fail(result.message);
    }
    refundedCents = result.refundCents;
  }

  const all = await getBrandOrders(order.id);
  if (all.length && all.every((b) => b.status === "cancelled")) {
    await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { fulfillment_status: "cancelled" }, prefer: "return=minimal", noStore: true });
  } else {
    await syncOrderFulfillment(order.id);
  }
  await recordOrderEvent(order.id, "brand_cancelled", { brand: brandOrder.brand_slug, reason, refundCents: refundedCents, wasBought: previous === "placed" }, input.actor);
  const sent = await email("refunded", { ...(await emailContext(order)), refundCents: refundedCents, message: reason });
  const boughtNote = previous === "placed" ? " It was already bought from the brand: ask them to cancel, or the cost is Street's." : "";
  return done(`Cancelled this part and refunded $${(refundedCents / 100).toFixed(2)}.${boughtNote}${sent.sent ? "" : " The email was not sent (no email service is set up)."}`);
}

/** A refund of a chosen amount, for a returned item, a price mistake or goodwill. */
export async function refundAmount(input: { orderId: string; amountCents: number | null; reason: unknown; actor: string }, deps: Deps = {}): Promise<ActionResult> {
  const refund = deps.refund ?? refundOrder;
  const email = deps.email ?? sendOrderEmail;
  const order = await getOrderById(input.orderId);
  if (!order || order.status !== "paid") return fail("Only a paid order can be refunded.");
  if (!canManageOrderFulfillment(order)) return fail(NONLIVE);
  if (!input.amountCents || input.amountCents < 1) return fail("Enter the amount to refund, like 25.00.");
  const reason = cleanText(input.reason, 300);
  if (!reason) return fail("Add a reason. It goes on the order's history.");
  const already = await totalRefundedCents(order.id);
  // Same order, same amount, same number of earlier refunds: a double click asks Stripe for the same refund twice and gets one.
  const result = await refund({ orderId: order.id, amountCents: input.amountCents, reason, actor: input.actor, key: `manual-${input.amountCents}-${already}` });
  if (!result.ok) return fail(result.message);
  const sent = await email("refunded", { ...(await emailContext(order)), refundCents: result.refundCents, message: reason });
  return done(`Refunded $${(result.refundCents / 100).toFixed(2)}.${sent.sent ? "" : " The refund email was not sent (no email service is set up)."}`);
}

export async function declineRequest(input: { requestId: string; note: unknown; actor: string }): Promise<ActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(input.requestId)) return fail("We could not find that request.");
  const pending = await supabaseRest<Array<{ order_id: string }>>(`order_requests?id=eq.${input.requestId}&status=eq.requested&select=order_id&limit=1`, { noStore: true });
  if (!pending[0]) return fail("That request was already handled.");
  const order = await getOrderById(pending[0].order_id);
  if (!order || !canManageOrderFulfillment(order)) return fail(NONLIVE);
  const rows = await supabaseRest<Array<{ id: string; order_id: string; kind: string }>>(`order_requests?id=eq.${input.requestId}&status=eq.requested`, { method: "PATCH", body: { status: "declined", resolved_at: new Date().toISOString(), resolved_by: input.actor.slice(0, 80), resolution_note: cleanText(input.note, 300) || null }, noStore: true });
  const request = rows[0];
  if (!request) return fail("That request was already handled.");
  await syncOrderFulfillment(request.order_id, true);
  await recordOrderEvent(request.order_id, "request_declined", { kind: request.kind, note: cleanText(input.note, 300) }, input.actor);
  return done("Request declined. Email the buyer to explain.");
}

/** A returned parcel arrived: refund the item price and close the return. */
export async function completeReturn(input: { requestId: string; refundCents: number | null; note: unknown; actor: string }, deps: Deps = {}): Promise<ActionResult> {
  const refund = deps.refund ?? refundOrder;
  const email = deps.email ?? sendOrderEmail;
  if (!/^[0-9a-f-]{36}$/i.test(input.requestId)) return fail("We could not find that request.");
  const found = await supabaseRest<Array<{ id: string; order_id: string; kind: string; status: string }>>(`order_requests?id=eq.${input.requestId}&select=id,order_id,kind,status&limit=1`, { noStore: true });
  const request = found[0];
  if (!request || request.kind !== "return") return fail("We could not find that return.");
  if (request.status !== "requested") return fail("That return was already handled.");
  const order = await getOrderById(request.order_id);
  if (!order || order.status !== "paid") return fail("That order is not paid.");
  if (!canManageOrderFulfillment(order)) return fail(NONLIVE);
  if (!input.refundCents || input.refundCents < 1) return fail("Enter how much to refund (the item price).");
  const result = await refund({ orderId: order.id, amountCents: input.refundCents, reason: cleanText(input.note, 300) || "Return received", actor: input.actor, key: `return-${request.id}` });
  if (!result.ok) return fail(result.message);
  const closed = await supabaseRest<Array<{ id: string }>>(`order_requests?id=eq.${request.id}&status=eq.requested`, { method: "PATCH", body: { status: "completed", resolved_at: new Date().toISOString(), resolved_by: input.actor.slice(0, 80), resolution_note: cleanText(input.note, 300) || null }, noStore: true });
  if (closed.length) {
    const refundedAll = (await totalRefundedCents(order.id)) >= (order.total_cents ?? 0);
    if (refundedAll) await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { fulfillment_status: "returned" }, prefer: "return=minimal", noStore: true });
    else await syncOrderFulfillment(order.id, true);
    await recordOrderEvent(order.id, "return_completed", { refundCents: result.refundCents, note: cleanText(input.note, 300) }, input.actor);
  }
  const sent = await email("return_received", { ...(await emailContext(order)), refundCents: result.refundCents });
  return done(`Return closed and $${(result.refundCents / 100).toFixed(2)} refunded.${sent.sent ? "" : " The email was not sent (no email service is set up)."}`);
}

/** Tells the buyer an order is taking longer than expected. Only for paid orders that are not finished. */
export async function sendDelayNote(input: { orderId: string; message: unknown; actor: string }, deps: Deps = {}): Promise<ActionResult> {
  const email = deps.email ?? sendOrderEmail;
  const order = await getOrderById(input.orderId);
  if (!order || order.status !== "paid") return fail("Only a paid order can get a delay note.");
  if (!canManageOrderFulfillment(order)) return fail(NONLIVE);
  if (["cancelled", "returned", "delivered"].includes(order.fulfillment_status)) return fail("This order is already finished.");
  const message = cleanText(input.message, 500);
  if (!message) return fail("Write a line for the buyer about the delay.");
  const sent = await email("delayed", { ...(await emailContext(order)), message }, { idempotencyKey: `order-${order.id}-delayed-${Math.floor(Date.now() / 60_000)}` });
  await recordOrderEvent(order.id, "delay_note_sent", { message, emailed: sent.sent }, input.actor);
  return done(sent.sent ? "The buyer has been emailed." : "The email was not sent (no email service is set up). The note is saved in the history.");
}

export async function saveInternalNote(input: { orderId: string; note: unknown; actor: string }): Promise<ActionResult> {
  const order = await getOrderById(input.orderId);
  if (!order) return fail("We could not find that order.");
  const note = typeof input.note === "string" ? input.note.replace(/\u0000/g, "").trim().slice(0, 2000) : "";
  await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { internal_note: note || null }, prefer: "return=minimal", noStore: true });
  await recordOrderEvent(order.id, "note_saved", { length: note.length }, input.actor);
  return done("Note saved.");
}


/** What cancelling this brand's part would refund (its items plus delivery), or null if it cannot be found. */
export async function brandOrderRefundCents(brandOrderId: string): Promise<number | null> {
  const brandOrder = await getBrandOrder(brandOrderId);
  return brandOrder && await paidOrderFor(brandOrder) ? (brandOrder.brand_subtotal_cents ?? 0) + (brandOrder.brand_shipping_cents ?? 0) : null;
}

/** What is still refundable on an order (its total less earlier refunds), or null if it cannot be found. */
export async function orderRefundableCents(orderId: string): Promise<number | null> {
  const order = await getOrderById(orderId);
  return order && canManageOrderFulfillment(order) ? Math.max(0, (order.total_cents ?? 0) - (await totalRefundedCents(order.id))) : null;
}
