import { createHmac, randomBytes } from "node:crypto";
import { supabaseRest } from "@/lib/supabase-rest";
import type { Quote } from "@/lib/checkout-quote";
import { isAddressComplete, normalizePostalCode } from "@/lib/checkout-destination";

/**
 * Orders. One `orders` row per checkout, one `order_items` row per line, one `brand_orders` row per brand
 * (the unit you actually buy by hand). `orders.status` is the payment state; the journey is
 * `fulfillment_status`. A paid order that is cancelled or returned stays "paid" and gets a refund row, so the
 * Sales page keeps counting it correctly (see 20261227_dropship_commerce.sql).
 */
export type ShipTo = { name: string; phone: string; line1: string; line2: string; city: string; state: string; postalCode: string; country: string };

export type OrderRow = {
  id: string;
  external_id: string;
  order_number: string;
  email: string;
  ship_to: ShipTo | null;
  status: "pending" | "paid" | "cancelled";
  fulfillment_status: string;
  placed_at: string;
  paid_at: string | null;
  subtotal_cents: number | null;
  shipping_cents: number | null;
  tax_cents: number | null;
  processing_fee_cents?: number | null;
  total_cents: number | null;
  customer_note: string | null;
  stripe_payment_intent_id: string | null;
  stripe_livemode: boolean;
  access_token: string | null;
  customer_id: string | null;
  is_test: boolean;
  internal_note?: string | null;
  stripe_fee_cents?: number | null;
};

export const dollars = (cents: number) => Number((cents / 100).toFixed(2));

export function newAccessToken(): string {
  return randomBytes(24).toString("base64url");
}

/** Salted hash of an email, the way the Sales page tells new from returning customers. Never the email itself. */
export function customerKey(email: string): string {
  const salt = process.env.CUSTOMER_KEY_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY || "street";
  return createHmac("sha256", salt).update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[a-z0-9-]{2,}$/i.test(email) ? email : null;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Validates the delivery address. Returns null when something needed is missing. */
export function cleanShipTo(raw: unknown): ShipTo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  // Two-letter country codes only: cutting a longer code down to two letters could pick the wrong country.
  const country = text(r.country, 3).toUpperCase();
  const shipTo: ShipTo = {
    name: text(r.name, 120),
    phone: text(r.phone, 40),
    line1: text(r.line1, 160),
    line2: text(r.line2, 160),
    city: text(r.city, 100),
    state: text(r.state, 60),
    postalCode: typeof r.postalCode === "string" ? normalizePostalCode(country, r.postalCode) ?? "" : "",
    country,
  };
  if (!isAddressComplete(shipTo)) return null;
  return shipTo;
}

export type Attribution = { anonymousUserId?: string | null; sessionId?: string | null; utmSource?: string | null; utmMedium?: string | null; utmCampaign?: string | null };

export type CreateOrderInput = {
  quote: Quote;
  email: string;
  shipTo: ShipTo;
  note: string;
  preorderAcknowledged: boolean;
  dutiesAcknowledged: boolean;
  livemode: boolean;
  markupPct: number;
  attribution?: Attribution;
  customerId?: string | null;
};

export async function recordOrderEvent(orderId: string, kind: string, detail: Record<string, unknown> = {}, actor = "system"): Promise<void> {
  try {
    await supabaseRest("order_events", { method: "POST", body: { order_id: orderId, kind, actor, detail }, prefer: "return=minimal" });
  } catch (error) {
    console.error("Street order event failed", kind, error);
  }
}

const clip = (value: string | null | undefined, max: number) => (value ? value.slice(0, max) : null);

/** Writes the order, its lines and one brand order per brand, all unpaid. Removes the order again if any part fails. */
export async function createPendingOrder(input: CreateOrderInput): Promise<{ orderId: string; orderNumber: string; accessToken: string }> {
  const { quote } = input;
  const numberRows = await supabaseRest<string | string[]>("rpc/next_order_number", { method: "POST", body: {}, noStore: true });
  const orderNumber = Array.isArray(numberRows) ? String(numberRows[0]) : String(numberRows);
  const accessToken = newAccessToken();
  const attribution = input.attribution ?? {};
  const [order] = await supabaseRest<Array<{ id: string }>>("orders", {
    method: "POST",
    body: {
      external_id: orderNumber,
      order_number: orderNumber,
      source: "native",
      placed_at: new Date().toISOString(),
      currency: "USD",
      gross_amount: dollars(quote.subtotalCents),
      shipping_amount: dollars(quote.shippingCents),
      tax_amount: dollars(quote.taxCents),
      status: "pending",
      fulfillment_status: "awaiting_payment",
      email: input.email,
      ship_to: input.shipTo,
      subtotal_cents: quote.subtotalCents,
      shipping_cents: quote.shippingCents,
      tax_cents: quote.taxCents,
      processing_fee_cents: quote.processingFeeCents,
      total_cents: quote.totalCents,
      markup_pct: input.markupPct,
      customer_note: clip(input.note, 600),
      preorder_acknowledged: input.preorderAcknowledged,
      duties_acknowledged: input.dutiesAcknowledged,
      stripe_livemode: input.livemode,
      is_test: !input.livemode,
      customer_key: customerKey(input.email),
      customer_id: input.customerId ?? null,
      access_token: accessToken,
      anonymous_user_id: clip(attribution.anonymousUserId, 80),
      session_id: clip(attribution.sessionId, 80),
      utm_source: clip(attribution.utmSource, 80),
      utm_medium: clip(attribution.utmMedium, 80),
      utm_campaign: clip(attribution.utmCampaign, 120),
    },
    noStore: true,
  });
  try {
    await supabaseRest("order_items", {
      method: "POST",
      body: quote.lines.map((line) => ({
        order_id: order.id,
        product_id: line.productId,
        product_slug: line.slug,
        title: line.title.slice(0, 300),
        brand_slug: line.brandSlug,
        variant_label: line.variantLabel || null,
        quantity: line.quantity,
        unit_price: dollars(line.unitCents),
        variant_external_id: line.variantId,
        brand_price_cents: line.brandUnitCents,
        street_price_cents: line.unitCents,
        source_url: line.sourceUrl,
        image_url: line.image,
        fulfillment_type: line.fulfillment.type,
        ship_note: clip(line.fulfillment.note, 300),
        customer_note: line.note || null,
      })),
      prefer: "return=minimal",
      noStore: true,
    });
    await supabaseRest("brand_orders", {
      method: "POST",
      body: quote.groups.map((group) => ({
        order_id: order.id,
        brand_slug: group.brandSlug,
        status: "awaiting_payment",
        brand_subtotal_cents: group.brandSubtotalCents,
        brand_shipping_cents: group.shipping?.cents ?? 0,
        shipping_option_name: group.shipping?.name ?? null,
      })),
      prefer: "return=minimal",
      noStore: true,
    });
  } catch (error) {
    await supabaseRest(`orders?id=eq.${order.id}`, { method: "DELETE", prefer: "return=minimal", noStore: true }).catch(() => undefined);
    throw error;
  }
  await recordOrderEvent(order.id, "created", { totalCents: quote.totalCents, country: input.shipTo.country });
  return { orderId: order.id, orderNumber, accessToken };
}

export async function attachPaymentIntent(orderId: string, paymentIntentId: string): Promise<void> {
  await supabaseRest(`orders?id=eq.${orderId}`, { method: "PATCH", body: { stripe_payment_intent_id: paymentIntentId }, prefer: "return=minimal", noStore: true });
}

const ORDER_COLUMNS = "id,external_id,order_number,email,ship_to,status,fulfillment_status,placed_at,paid_at,subtotal_cents,shipping_cents,tax_cents,processing_fee_cents,total_cents,customer_note,stripe_payment_intent_id,stripe_livemode,access_token,customer_id,is_test,internal_note,stripe_fee_cents";

export async function getOrderById(id: string): Promise<OrderRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await supabaseRest<OrderRow[]>(`orders?id=eq.${id}&select=${ORDER_COLUMNS}&limit=1`, { noStore: true });
  return rows[0] ?? null;
}

export async function getOrderByNumber(orderNumber: string): Promise<OrderRow | null> {
  if (!/^ST-\d{4,9}$/.test(orderNumber)) return null;
  const rows = await supabaseRest<OrderRow[]>(`orders?order_number=eq.${orderNumber}&select=${ORDER_COLUMNS}&limit=1`, { noStore: true });
  return rows[0] ?? null;
}

export async function getOrderByPaymentIntent(paymentIntentId: string): Promise<OrderRow | null> {
  if (!/^pi_[A-Za-z0-9_]+$/.test(paymentIntentId)) return null;
  const rows = await supabaseRest<OrderRow[]>(`orders?stripe_payment_intent_id=eq.${paymentIntentId}&select=${ORDER_COLUMNS}&limit=1`, { noStore: true });
  return rows[0] ?? null;
}

export type OrderItemRow = {
  id: string; product_id: string | null; product_slug: string | null; title: string; brand_slug: string | null; variant_label: string | null; quantity: number;
  unit_price: string | number; street_price_cents: number | null; brand_price_cents: number | null; image_url: string | null; source_url: string | null;
  fulfillment_type: string | null; ship_note: string | null; customer_note: string | null; variant_external_id: string | null; order_id?: string;
};
export type BrandOrderRow = {
  id: string; order_id: string; brand_slug: string; status: string; brand_subtotal_cents: number; brand_shipping_cents: number; shipping_option_name: string | null;
  actual_cost_cents: number | null; brand_order_number: string | null; tracking_number: string | null; tracking_carrier: string | null; tracking_url: string | null;
  placed_at: string | null; shipped_at: string | null; delivered_at: string | null; placed_by: string | null; note: string | null;
};

export async function getOrderItems(orderId: string): Promise<OrderItemRow[]> {
  return supabaseRest<OrderItemRow[]>(`order_items?order_id=eq.${orderId}&select=*&order=title.asc`, { noStore: true });
}

export async function getBrandOrders(orderId: string): Promise<BrandOrderRow[]> {
  return supabaseRest<BrandOrderRow[]>(`brand_orders?order_id=eq.${orderId}&select=*&order=brand_slug.asc`, { noStore: true });
}

export type OrderEventRow = { id: number; at: string; kind: string; detail: Record<string, unknown> };

/** Shopper-safe timeline data. Actor/internal audit fields are intentionally not exposed here. */
export async function getOrderEvents(orderId: string): Promise<OrderEventRow[]> {
  return supabaseRest<OrderEventRow[]>(`order_events?order_id=eq.${orderId}&select=id,at,kind,detail&order=at.desc&limit=100`, { noStore: true });
}

/** Constant-time check of an order link's token. */
export function tokenMatches(order: Pick<OrderRow, "access_token">, token: string | null | undefined): boolean {
  if (!order.access_token || !token || token.length !== order.access_token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ order.access_token.charCodeAt(i);
  return diff === 0;
}

export type PaidResult = { order: OrderRow; newlyPaid: boolean };

/**
 * Marks an order paid after Stripe says the money arrived. Safe to call any number of times (the webhook and
 * the success page both do): only the first call changes anything and reports newlyPaid = true, which is
 * when the confirmation email goes out.
 */
export async function markOrderPaid(order: OrderRow, details: { amountReceived: number; livemode: boolean; feeCents?: number | null }, nowIso = new Date().toISOString()): Promise<PaidResult> {
  if (order.status === "paid") return { order, newlyPaid: false };
  if (order.status === "cancelled") {
    // Money arrived for an order we had already given up on. Reopen it so it is not lost, and flag it.
    await recordOrderEvent(order.id, "paid_after_cancel", { amountReceived: details.amountReceived });
  }
  const matches = order.total_cents == null || order.total_cents === details.amountReceived;
  const updated = await supabaseRest<OrderRow[]>(`orders?id=eq.${order.id}&status=in.(pending,cancelled)`, {
    method: "PATCH",
    body: {
      status: "paid",
      paid_at: nowIso,
      cancelled_at: null,
      fulfillment_status: matches ? "queued" : "needs_attention",
      stripe_livemode: details.livemode,
      is_test: !details.livemode,
      ...(details.feeCents != null ? { stripe_fee_cents: details.feeCents } : {}),
    },
    noStore: true,
  });
  if (!updated.length) {
    // Someone else (the webhook, in parallel) got there first.
    const current = await getOrderById(order.id);
    return { order: current ?? order, newlyPaid: false };
  }
  await supabaseRest(`brand_orders?order_id=eq.${order.id}&status=eq.awaiting_payment`, { method: "PATCH", body: { status: "queued" }, prefer: "return=minimal", noStore: true });
  await recordOrderEvent(order.id, "paid", { amountReceived: details.amountReceived, livemode: details.livemode });
  if (!matches) await recordOrderEvent(order.id, "amount_mismatch", { expected: order.total_cents, received: details.amountReceived });
  return { order: { ...order, ...updated[0] }, newlyPaid: true };
}

/** Gives up on an unpaid order (the payment was abandoned or cancelled). A paid order is never touched. */
export async function cancelUnpaidOrder(orderId: string, reason: string): Promise<boolean> {
  const updated = await supabaseRest<Array<{ id: string }>>(`orders?id=eq.${orderId}&status=eq.pending`, {
    method: "PATCH",
    body: { status: "cancelled", cancelled_at: new Date().toISOString(), fulfillment_status: "cancelled" },
    noStore: true,
  });
  if (!updated.length) return false;
  await supabaseRest(`brand_orders?order_id=eq.${orderId}&status=eq.awaiting_payment`, { method: "PATCH", body: { status: "cancelled" }, prefer: "return=minimal", noStore: true });
  await recordOrderEvent(orderId, "cancelled_unpaid", { reason });
  return true;
}

export type Customer = { id: string; email: string; name: string | null };

/** Finds the account for an email, creating it when this is the first time. Emails are stored in lower case. */
export async function ensureCustomer(email: string, name?: string | null): Promise<Customer> {
  const clean = email.trim().toLowerCase();
  const find = async () => (await supabaseRest<Customer[]>(`customers?email=eq.${encodeURIComponent(clean)}&select=id,email,name&limit=1`, { noStore: true }))[0] ?? null;
  const existing = await find();
  if (existing) return existing;
  try {
    const [created] = await supabaseRest<Customer[]>("customers", { method: "POST", body: { email: clean, name: name?.trim() || null }, noStore: true });
    return created;
  } catch (error) {
    const raced = await find();
    if (raced) return raced;
    throw error;
  }
}

/** Ties a paid order (and any earlier guest orders from the same email) to the customer's account. */
export async function linkOrdersToCustomer(customerId: string, email: string): Promise<void> {
  await supabaseRest(`orders?email=eq.${encodeURIComponent(email.trim().toLowerCase())}&customer_id=is.null`, { method: "PATCH", body: { customer_id: customerId }, prefer: "return=minimal", noStore: true });
}
