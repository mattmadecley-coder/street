import type { BrandOrderRow, OrderItemRow, OrderRow } from "@/lib/orders";
import type { OrderEmailContext, OrderEmailKind } from "@/lib/order-emails";

/** The emails a buyer can get, in the order they usually happen, with when each one goes out. */
export const ORDER_EMAIL_KINDS: Array<{ kind: OrderEmailKind; label: string; when: string }> = [
  { kind: "confirmed", label: "Order confirmed", when: "Sent right after the buyer pays." },
  { kind: "shipped", label: "Order shipped", when: "Sent when you save tracking for a brand's part of the order." },
  { kind: "delayed", label: "Order delayed", when: "Sent when you use Tell the buyer about a delay on an order." },
  { kind: "cancelled", label: "Order cancelled", when: "Sent when you cancel and refund an order, or one brand's part of it." },
  { kind: "refunded", label: "Refund sent", when: "Sent when you refund an amount." },
  { kind: "return_received", label: "Return received", when: "Sent when you mark a returned parcel as arrived and refund it." },
  { kind: "request_received", label: "Request received", when: "Sent when a buyer asks to cancel or return an order." },
  { kind: "checkout_reminder", label: "Left in cart", when: "One reminder, 1 to 20 hours after someone starts checkout and does not pay. Off until CHECKOUT_REMINDER_EMAILS is set to on." },
  { kind: "check_in", label: "How is your order", when: "One email, 10 days after an order ships. Off until ORDER_CHECKIN_EMAILS is set to on." },
];

const SAMPLE_ORDER: OrderRow = {
  id: "00000000-0000-4000-8000-000000000042",
  external_id: "ST-10042",
  order_number: "ST-10042",
  email: "ada@example.com",
  ship_to: { name: "Ada Sample", phone: "", line1: "12 Example Street", line2: "", city: "Toronto", state: "ON", postalCode: "M5V 2T6", country: "CA" },
  status: "paid",
  fulfillment_status: "placed",
  placed_at: "2026-12-10T15:00:00Z",
  paid_at: "2026-12-10T15:01:00Z",
  subtotal_cents: 11400,
  shipping_cents: 900,
  tax_cents: 0,
  total_cents: 12300,
  customer_note: null,
  stripe_payment_intent_id: null,
  stripe_livemode: false,
  access_token: null,
  customer_id: null,
  is_test: true,
};

const item = (id: string, over: Partial<OrderItemRow>): OrderItemRow => ({
  id, product_id: null, product_slug: null, title: "", brand_slug: "sample-brand", variant_label: null, quantity: 1, unit_price: 0, street_price_cents: 0, brand_price_cents: 0,
  image_url: null, source_url: null, fulfillment_type: "in_stock", ship_note: null, customer_note: null, variant_external_id: null, ...over,
});

const SAMPLE_ITEMS: OrderItemRow[] = [
  item("i1", { title: "Washed Boxy Hoodie", variant_label: "M", unit_price: 78, street_price_cents: 7800, brand_price_cents: 6500 }),
  item("i2", { title: "Logo Cap", unit_price: 36, street_price_cents: 3600, brand_price_cents: 3000, fulfillment_type: "preorder", ship_note: "Pre-order: ships in 4 to 6 weeks" }),
];

const SAMPLE_BRAND_ORDER: BrandOrderRow = {
  id: "b1", order_id: SAMPLE_ORDER.id, brand_slug: "sample-brand", status: "shipped", brand_subtotal_cents: 9500, brand_shipping_cents: 900, shipping_option_name: "Standard",
  actual_cost_cents: null, brand_order_number: "#1234", tracking_number: "1Z999AA10123456784", tracking_carrier: "UPS", tracking_url: "https://example.com/track/1Z999AA10123456784",
  placed_at: "2026-12-11T10:00:00Z", shipped_at: "2026-12-12T10:00:00Z", delivered_at: null, placed_by: "you", note: null,
};

/** Made-up order details, so the emails can be read and checked without a real order. */
export function sampleEmailContext(kind: OrderEmailKind, base: { siteUrl: string; supportEmail: string; returnDays: number }): OrderEmailContext {
  const ctx: OrderEmailContext = { order: SAMPLE_ORDER, items: SAMPLE_ITEMS, brandOrders: [SAMPLE_BRAND_ORDER], ...base };
  switch (kind) {
    case "shipped": return { ...ctx, shipped: SAMPLE_BRAND_ORDER };
    case "delayed": return { ...ctx, message: "The brand is restocking this item. We expect to ship in about two weeks." };
    case "cancelled": return { ...ctx, refundCents: 12300, message: "Sold out at the brand." };
    case "refunded": return { ...ctx, refundCents: 2500, message: "Item arrived with a small mark." };
    case "return_received": return { ...ctx, refundCents: 7800 };
    default: return ctx;
  }
}
