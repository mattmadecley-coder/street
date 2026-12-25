import { supabaseRest, supabaseRestPage } from "@/lib/supabase-rest";
import { loadOrderSource, sourceDetail } from "@/lib/order-sources";
import { LIVE_ORDER_FILTER, NONLIVE_ORDER_FILTER, LIVE_FULFILLMENT_JOIN_FILTER, PAID_LIVE_ORDER_JOIN_FILTER, isLiveFulfillmentOrder } from "@/lib/order-mode";
import { getBrandOrders, getOrderById, getOrderItems, type BrandOrderRow, type OrderItemRow, type OrderRow } from "@/lib/orders";

/** What the admin Orders pages read. Kept apart from the actions in lib/admin-orders.ts. */
export type OrderView = "queue" | "progress" | "requests" | "all" | "test" | "unpaid";
export const ORDER_VIEWS: Array<{ id: OrderView; label: string }> = [
  { id: "queue", label: "To buy" },
  { id: "progress", label: "In progress" },
  { id: "requests", label: "Requests" },
  { id: "all", label: "All paid" },
  { id: "test", label: "Test orders" },
  { id: "unpaid", label: "Unpaid" },
];

export type OrderListRow = Pick<OrderRow, "id" | "order_number" | "email" | "status" | "fulfillment_status" | "placed_at" | "paid_at" | "total_cents" | "is_test" | "stripe_livemode" | "ship_to">;
const LIST_COLUMNS = "id,order_number,email,status,fulfillment_status,placed_at,paid_at,total_cents,is_test,stripe_livemode,ship_to";

/** The delivery address as the lines you would write on a parcel. */
export function formatAddress(shipTo: OrderRow["ship_to"]): string {
  if (!shipTo) return "";
  const cityLine = [shipTo.city, shipTo.state, shipTo.postalCode].filter(Boolean).join(", ");
  return [shipTo.name, shipTo.line1, shipTo.line2, cityLine, shipTo.country, shipTo.phone ? `Phone: ${shipTo.phone}` : ""].filter(Boolean).join("\n");
}

/** Keeps a search box from changing the query: only characters that can be in an order number or email. */
export function safeSearch(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9@._+\-]/g, "").slice(0, 80);
}

export async function listOrders(view: OrderView, search: string, limit = 100): Promise<OrderListRow[]> {
  const q = safeSearch(search);
  const searchFilter = q ? (/^st-?\d+$/i.test(q) ? `&order_number=ilike.${encodeURIComponent(q.toUpperCase().replace(/^ST-?/, "ST-"))}*` : `&email=ilike.*${encodeURIComponent(q)}*`) : "";
  const base = `orders?select=${LIST_COLUMNS}&order_number=not.is.null&limit=${limit}${searchFilter}`;
  switch (view) {
    case "unpaid":
      return supabaseRest<OrderListRow[]>(`${base}&status=neq.paid&${LIVE_ORDER_FILTER}&order=placed_at.desc`, { noStore: true });
    case "test":
      return supabaseRest<OrderListRow[]>(`${base}&${NONLIVE_ORDER_FILTER}&order=placed_at.desc`, { noStore: true });
    case "all":
      return supabaseRest<OrderListRow[]>(`${base}&status=eq.paid&${LIVE_ORDER_FILTER}&order=paid_at.desc`, { noStore: true });
    case "progress":
      return supabaseRest<OrderListRow[]>(`${base}&status=eq.paid&${LIVE_ORDER_FILTER}&fulfillment_status=in.(queued,partially_placed,placed,shipped,needs_attention,return_requested)&order=paid_at.asc`, { noStore: true });
    case "requests": {
      const open = await supabaseRest<Array<{ order_id: string }>>("order_requests?status=eq.requested&select=order_id,orders!inner(id)&" + PAID_LIVE_ORDER_JOIN_FILTER + "&limit=200", { noStore: true });
      const ids = [...new Set(open.map((row) => row.order_id))];
      if (!ids.length) return [];
      return supabaseRest<OrderListRow[]>(`${base}&id=in.(${ids.join(",")})&status=eq.paid&${LIVE_ORDER_FILTER}&order=paid_at.asc`, { noStore: true });
    }
    default:
      return [];
  }
}

export type QueueItem = OrderItemRow & { currentBrandPriceCents: number | null; soldOutAtSync: boolean };
export type QueueEntry = { brandOrder: BrandOrderRow; order: OrderRow; items: QueueItem[] };
export type QueueGroup = { slug: string; name: string; storeUrl: string | null; toBuy: QueueEntry[]; waiting: QueueEntry[] };

const dollarsToCents = (value: unknown) => (value === null || value === undefined || value === "" ? null : Math.round(Number(value) * 100));

/** Everything that still has to be bought from a brand or is waiting on tracking, grouped by brand. */
export async function loadQueue(): Promise<QueueGroup[]> {
  const brandOrders = await supabaseRest<BrandOrderRow[]>("brand_orders?status=in.(queued,needs_attention,placed)&select=*,orders!inner(id)&" + LIVE_FULFILLMENT_JOIN_FILTER + "&limit=500", { noStore: true });
  if (!brandOrders.length) return [];
  const orderIds = [...new Set(brandOrders.map((b) => b.order_id))];
  const [orders, items] = await Promise.all([
    supabaseRest<OrderRow[]>(`orders?id=in.(${orderIds.join(",")})&status=eq.paid&${LIVE_ORDER_FILTER}&select=*`, { noStore: true }),
    supabaseRest<OrderItemRow[]>(`order_items?order_id=in.(${orderIds.join(",")})&select=*&limit=2000`, { noStore: true }),
  ]);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const slugs = [...new Set(brandOrders.map((b) => b.brand_slug).filter((s) => /^[a-z0-9-]+$/.test(s)))];
  const brands = slugs.length ? await supabaseRest<Array<{ slug: string; name: string; store_url: string | null }>>(`brands?slug=in.(${slugs.join(",")})&select=slug,name,store_url`, { noStore: true }).catch(() => []) : [];
  const brandBySlug = new Map(brands.map((b) => [b.slug, b]));

  // Today's brand price and stock from the last catalog sync, so a changed price or a sold-out size is seen before buying.
  const productIds = [...new Set(items.map((i) => i.product_id).filter((id): id is string => Boolean(id) && /^[0-9a-f-]{36}$/i.test(id as string)))];
  const variants = productIds.length
    ? await supabaseRest<Array<{ product_id: string; external_id: string | null; price: string | number | null; available: boolean | null }>>(`product_variants?product_id=in.(${productIds.join(",")})&select=product_id,external_id,price,available&limit=5000`, { noStore: true }).catch(() => [])
    : [];
  const variantKey = (productId: string, externalId: string | null) => `${productId}:${externalId ?? ""}`;
  const variantByKey = new Map(variants.map((v) => [variantKey(v.product_id, v.external_id), v]));

  const groups = new Map<string, QueueGroup>();
  for (const brandOrder of brandOrders) {
    const order = orderById.get(brandOrder.order_id);
    if (!order || !isLiveFulfillmentOrder(order)) continue;
    const entryItems: QueueItem[] = items
      .filter((item) => item.order_id === brandOrder.order_id && item.brand_slug === brandOrder.brand_slug)
      .map((item) => {
        const variant = item.product_id && item.variant_external_id ? variantByKey.get(variantKey(item.product_id, item.variant_external_id)) : undefined;
        return { ...item, currentBrandPriceCents: variant ? dollarsToCents(variant.price) : null, soldOutAtSync: variant ? variant.available === false : false };
      });
    const brand = brandBySlug.get(brandOrder.brand_slug);
    const group = groups.get(brandOrder.brand_slug) ?? { slug: brandOrder.brand_slug, name: brand?.name ?? brandOrder.brand_slug, storeUrl: brand?.store_url ?? null, toBuy: [], waiting: [] };
    (brandOrder.status === "placed" ? group.waiting : group.toBuy).push({ brandOrder, order, items: entryItems });
    groups.set(brandOrder.brand_slug, group);
  }
  const byPaid = (a: QueueEntry, b: QueueEntry) => (a.order.paid_at ?? "").localeCompare(b.order.paid_at ?? "");
  return [...groups.values()].map((g) => ({ ...g, toBuy: g.toBuy.sort(byPaid), waiting: g.waiting.sort(byPaid) })).sort((a, b) => b.toBuy.length - a.toBuy.length || a.name.localeCompare(b.name));
}

export type OrderDetail = {
  /** Where the buyer came from ("instagram / paid social, campaign: spring drop"), or null when the link carried no tags. */
  source: string | null;
  order: OrderRow;
  items: OrderItemRow[];
  brandOrders: BrandOrderRow[];
  brandNames: Record<string, string>;
  refunds: Array<{ amount: string | number; refunded_at: string | null; reason: string | null; created_by: string | null; stripe_refund_id: string | null }>;
  requests: Array<{ id: string; kind: string; status: string; reason: string | null; created_at: string; resolved_at: string | null; resolved_by: string | null; resolution_note: string | null }>;
  events: Array<{ id: number; at: string; actor: string; kind: string; detail: Record<string, unknown> }>;
};

export async function loadOrderDetail(id: string): Promise<OrderDetail | null> {
  const order = await getOrderById(id);
  if (!order) return null;
  const [items, brandOrders, refunds, requests, events, sourceRow] = await Promise.all([
    getOrderItems(order.id),
    getBrandOrders(order.id),
    supabaseRest<OrderDetail["refunds"]>(`order_refunds?order_id=eq.${order.id}&select=amount,refunded_at,reason,created_by,stripe_refund_id&order=refunded_at.asc`, { noStore: true }),
    supabaseRest<OrderDetail["requests"]>(`order_requests?order_id=eq.${order.id}&select=*&order=created_at.desc`, { noStore: true }),
    supabaseRest<OrderDetail["events"]>(`order_events?order_id=eq.${order.id}&select=id,at,actor,kind,detail&order=at.asc&limit=300`, { noStore: true }),
    loadOrderSource(order.id),
  ]);
  const slugs = [...new Set([...items.map((i) => i.brand_slug), ...brandOrders.map((b) => b.brand_slug)].filter((s): s is string => Boolean(s) && /^[a-z0-9-]+$/.test(s as string)))];
  const brandNames: Record<string, string> = {};
  if (slugs.length) {
    const brands = await supabaseRest<Array<{ slug: string; name: string }>>(`brands?slug=in.(${slugs.join(",")})&select=slug,name`, { noStore: true }).catch(() => []);
    for (const brand of brands) brandNames[brand.slug] = brand.name;
  }
  return { source: sourceRow ? sourceDetail(sourceRow) : null, order, items, brandOrders, brandNames, refunds, requests, events };
}

/** Money lines for one order, in cents. Profit counts what the shopper paid for items and shipping, less what the brands cost and what was refunded. */
export function orderMoney(detail: Pick<OrderDetail, "order" | "items" | "brandOrders" | "refunds">) {
  const { order, items, brandOrders, refunds } = detail;
  const itemsCents = items.reduce((sum, item) => sum + (item.street_price_cents ?? Math.round(Number(item.unit_price) * 100)) * item.quantity, 0);
  const brandItemsCents = items.reduce((sum, item) => sum + (item.brand_price_cents ?? 0) * item.quantity, 0);
  const brandShippingCents = brandOrders.reduce((sum, b) => sum + b.brand_shipping_cents, 0);
  const actualCostKnown = brandOrders.length > 0 && brandOrders.every((b) => b.actual_cost_cents !== null);
  const actualCostCents = brandOrders.reduce((sum, b) => sum + (b.actual_cost_cents ?? 0), 0);
  const refundedCents = refunds.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
  const expectedCostCents = brandItemsCents + brandShippingCents;
  const costCents = actualCostKnown ? actualCostCents : expectedCostCents;
  const feeCents = order.stripe_fee_cents ?? 0;
  const profitCents = (order.total_cents ?? 0) - (order.tax_cents ?? 0) - refundedCents - costCents - feeCents;
  return { itemsCents, brandItemsCents, brandShippingCents, expectedCostCents, actualCostKnown, actualCostCents, costCents, refundedCents, feeCents, profitCents, markupCents: itemsCents - brandItemsCents };
}

export async function countWork(): Promise<{ toBuy: number; requests: number }> {
  const [queued, requests] = await Promise.all([
    supabaseRestPage("brand_orders?status=in.(queued,needs_attention)&select=id,orders!inner(id)&" + LIVE_FULFILLMENT_JOIN_FILTER, { from: 0, to: 0 }, { noStore: true, requireTotal: true }),
    supabaseRestPage("order_requests?status=eq.requested&select=id,orders!inner(id)&" + PAID_LIVE_ORDER_JOIN_FILTER, { from: 0, to: 0 }, { noStore: true, requireTotal: true }),
  ]);
  return { toBuy: queued.total, requests: requests.total };
}

export function adminLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: "To buy", partially_placed: "Part bought", placed: "Bought", shipped: "Shipped", delivered: "Delivered",
    needs_attention: "Needs attention", cancelled: "Cancelled", return_requested: "Return requested", returned: "Returned", awaiting_payment: "Not paid",
  };
  return labels[status] ?? status;
}
