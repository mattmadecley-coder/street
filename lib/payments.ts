import { supabaseRest } from "@/lib/supabase-rest";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { stripeGet, stripeMode, stripePost, type StripePaymentIntent, type StripeRefund } from "@/lib/stripe-api";
import {
  attachPaymentIntent, cancelUnpaidOrder, dollars, ensureCustomer, getBrandOrders, getOrderById, getOrderByPaymentIntent, getOrderItems, linkOrdersToCustomer,
  markOrderPaid, recordOrderEvent, type OrderRow, type ShipTo,
} from "@/lib/orders";
import { sendOrderEmail, siteUrl } from "@/lib/order-emails";
import { sendMetaPurchase } from "@/lib/meta-conversions";

/** Everything that talks to Stripe about an order: take the payment, settle it, refund it. */

export function describeOrderForStripe(orderNumber: string, itemCount: number): string {
  return `Street order ${orderNumber} (${itemCount} item${itemCount === 1 ? "" : "s"})`;
}

/** Creates the card payment for an order. The amount is the order's own total, never anything from the browser. */
export async function createPaymentIntent(order: { taxCalculationId?: string; id: string; orderNumber: string; totalCents: number; email: string; shipTo: ShipTo; itemCount: number }): Promise<StripePaymentIntent> {
  const params: Record<string, string> = {
    amount: String(order.totalCents),
    currency: "usd",
    "automatic_payment_methods[enabled]": "true",
    description: describeOrderForStripe(order.orderNumber, order.itemCount),
    receipt_email: order.email,
    "metadata[order_id]": order.id,
    "metadata[order_number]": order.orderNumber,
    "shipping[name]": order.shipTo.name,
    "shipping[address][line1]": order.shipTo.line1,
    "shipping[address][city]": order.shipTo.city,
    "shipping[address][country]": order.shipTo.country,
  };
  if (order.taxCalculationId) params["hooks[inputs][tax][calculation]"] = order.taxCalculationId;
  if (order.shipTo.line2) params["shipping[address][line2]"] = order.shipTo.line2;
  if (order.shipTo.state) params["shipping[address][state]"] = order.shipTo.state;
  if (order.shipTo.postalCode) params["shipping[address][postal_code]"] = order.shipTo.postalCode;
  if (order.shipTo.phone) params["shipping[phone]"] = order.shipTo.phone;
  const intent = await stripePost<StripePaymentIntent>("payment_intents", params, `pi-${order.id}`);
  await attachPaymentIntent(order.id, intent.id);
  return intent;
}

export async function retrievePaymentIntent(id: string): Promise<StripePaymentIntent> {
  return stripeGet<StripePaymentIntent>(`payment_intents/${id}`, { "expand[]": "latest_charge.balance_transaction" });
}

function stripeFeeCents(intent: StripePaymentIntent): number | null {
  const charge = intent.latest_charge;
  if (!charge || typeof charge === "string") return null;
  const balance = charge.balance_transaction;
  return balance && typeof balance === "object" && typeof balance.fee === "number" ? balance.fee : null;
}

export type SettleResult =
  | { state: "paid"; order: OrderRow; newlyPaid: boolean }
  | { state: "processing"; order: OrderRow }
  | { state: "failed"; order: OrderRow; message: string }
  | { state: "unknown" };

/**
 * Looks at what Stripe says about a payment and brings the order in line. The webhook calls it, and so does
 * the confirmation page (so an order is never stuck unpaid just because a webhook is late or not set up).
 * Only the first call that sees the money sends the confirmation email.
 */
export async function settlePayment(paymentIntentId: string, hint?: StripePaymentIntent): Promise<SettleResult> {
  const order = await getOrderByPaymentIntent(paymentIntentId);
  if (!order) return { state: "unknown" };
  const intent = hint && hint.id === paymentIntentId && hint.status === "succeeded" && stripeFeeCents(hint) != null ? hint : await retrievePaymentIntent(paymentIntentId);

  if (intent.status === "succeeded") {
    const paid = await markOrderPaid(order, { amountReceived: intent.amount_received ?? intent.amount, livemode: intent.livemode, feeCents: stripeFeeCents(intent) });
    if (paid.newlyPaid) await afterFirstPayment(paid.order);
    return { state: "paid", order: paid.order, newlyPaid: paid.newlyPaid };
  }
  if (intent.status === "processing" || intent.status === "requires_action" || intent.status === "requires_confirmation") return { state: "processing", order };
  if (intent.status === "canceled") {
    await cancelUnpaidOrder(order.id, "payment cancelled");
    return { state: "failed", order, message: "The payment was cancelled." };
  }
  return { state: "failed", order, message: intent.last_payment_error?.message ?? "The payment did not go through." };
}

/** What happens once, the first time an order is seen as paid: account, email. */
async function afterFirstPayment(order: OrderRow): Promise<void> {
  try {
    const customer = await ensureCustomer(order.email, order.ship_to?.name ?? null);
    await supabaseRest(`orders?id=eq.${order.id}`, { method: "PATCH", body: { customer_id: customer.id }, prefer: "return=minimal", noStore: true });
    await linkOrdersToCustomer(customer.id, order.email);
  } catch (error) {
    console.error("Street customer link failed", error);
  }
  try {
    const settings = await getCommerceSettings();
    const [items, brandOrders] = await Promise.all([getOrderItems(order.id), getBrandOrders(order.id)]);
    // Browser Purchase and server-side CAPI use the same order number as their
    // event ID, so Meta can deduplicate them when a CAPI token is configured.
    await sendMetaPurchase({ order, items, siteUrl: siteUrl() });
    await sendOrderEmail("confirmed", { order, items, brandOrders, siteUrl: siteUrl(), supportEmail: settings.supportEmail, returnDays: settings.returnDays });
  } catch (error) {
    console.error("Street confirmation email failed", error);
  }
}

export function stripeConfigured(): boolean {
  return stripeMode() !== null;
}

export type RefundOutcome = { ok: true; refundCents: number; stripeRefundId: string } | { ok: false; message: string };

/** Refunds part or all of an order to the buyer's card and records it. Idempotent per `key`. */
export async function refundOrder(input: { orderId: string; amountCents: number; reason: string; actor: string; key: string }): Promise<RefundOutcome> {
  const order = await getOrderById(input.orderId);
  if (!order || order.status !== "paid" || !order.stripe_payment_intent_id) return { ok: false, message: "That order has no payment to refund." };
  const alreadyRows = await supabaseRest<Array<{ amount: string | number }>>(`order_refunds?order_id=eq.${order.id}&select=amount`, { noStore: true });
  const alreadyCents = alreadyRows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
  const remaining = (order.total_cents ?? 0) - alreadyCents;
  if (input.amountCents < 1 || input.amountCents > remaining) return { ok: false, message: `You can refund up to $${(remaining / 100).toFixed(2)} on this order.` };
  try {
    const refund = await stripePost<StripeRefund>("refunds", {
      payment_intent: order.stripe_payment_intent_id,
      amount: String(input.amountCents),
      "metadata[order_id]": order.id,
      "metadata[actor]": input.actor.slice(0, 80),
    }, `refund-${order.id}-${input.key}`);
    await recordRefund(order.id, refund.id, input.amountCents, input.reason, input.actor);
    return { ok: true, refundCents: input.amountCents, stripeRefundId: refund.id };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Stripe could not refund this payment." };
  }
}

/** Writes a refund row once per Stripe refund id (the dashboard, the webhook and this app can all report the same one). */
export async function recordRefund(orderId: string, stripeRefundId: string, amountCents: number, reason: string, actor: string): Promise<boolean> {
  const existing = await supabaseRest<Array<{ id: string }>>(`order_refunds?stripe_refund_id=eq.${encodeURIComponent(stripeRefundId)}&select=id&limit=1`, { noStore: true });
  if (existing.length) return false;
  await supabaseRest("order_refunds", {
    method: "POST",
    body: { order_id: orderId, amount: dollars(amountCents), refunded_at: new Date().toISOString(), reason: reason.slice(0, 300) || null, stripe_refund_id: stripeRefundId, created_by: actor },
    prefer: "return=minimal",
    noStore: true,
  });
  await recordOrderEvent(orderId, "refunded", { amountCents, stripeRefundId, reason }, actor);
  return true;
}
