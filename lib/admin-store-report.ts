import { supabaseRest } from "@/lib/supabase-rest";
import { orderMoney } from "@/lib/admin-orders-data";

/**
 * Money numbers for the admin Home: how many orders, what came in, what it cost, what is left.
 * Profit is an estimate until each brand order has its real cost entered; it takes off the brand price,
 * the brand's delivery charge, refunds and Stripe's fee. A cancelled brand part costs nothing.
 */
export type ReportOrder = { id: string; total_cents: number | null; tax_cents: number | null; stripe_fee_cents: number | null; is_test: boolean | null; fulfillment_status?: string | null };
export type ReportItem = { order_id: string; brand_slug: string | null; quantity: number; street_price_cents: number | null; unit_price: string | number; brand_price_cents: number | null };
export type ReportBrandOrder = { order_id: string; brand_slug: string; status: string; brand_shipping_cents: number; actual_cost_cents: number | null };
export type ReportRefund = { order_id: string; amount: string | number };

export type StoreReport = {
  orders: number;
  testOrders: number;
  /** Paid by shoppers, before refunds. */
  paidCents: number;
  refundedCents: number;
  /** Paid minus refunds. */
  salesCents: number;
  costCents: number;
  feeCents: number;
  profitCents: number;
  /** True when every counted order has the real cost entered for each of its brand parts. */
  allCostsKnown: boolean;
  byBrand: Array<{ label: string; count: number }>;
  truncated: boolean;
};

const group = <T extends { order_id: string }>(rows: T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.order_id, [...(map.get(row.order_id) ?? []), row]);
  return map;
};

export function summarizeStoreOrders(orders: ReportOrder[], items: ReportItem[], brandOrders: ReportBrandOrder[], refunds: ReportRefund[], truncated = false): StoreReport {
  const itemsBy = group(items);
  const brandsBy = group(brandOrders);
  const refundsBy = group(refunds);
  const liveOrders = orders.filter((order) => !order.is_test);
  const report: StoreReport = { orders: liveOrders.length, testOrders: orders.length - liveOrders.length, paidCents: 0, refundedCents: 0, salesCents: 0, costCents: 0, feeCents: 0, profitCents: 0, allCostsKnown: true, byBrand: [], truncated };
  const perBrand = new Map<string, number>();

  for (const order of liveOrders) {
    const allBrandOrders = brandsBy.get(order.id) ?? [];
    const live = allBrandOrders.filter((b) => b.status !== "cancelled");
    const liveBrands = new Set(live.map((b) => b.brand_slug));
    const liveItems = (itemsBy.get(order.id) ?? []).filter((item) => !item.brand_slug || liveBrands.has(item.brand_slug));
    const money = orderMoney({
      order: order as never,
      items: liveItems as never,
      brandOrders: live as never,
      refunds: (refundsBy.get(order.id) ?? []) as never,
    });
    report.paidCents += order.total_cents ?? 0;
    report.refundedCents += money.refundedCents;
    report.costCents += money.costCents;
    report.feeCents += money.feeCents;
    report.profitCents += money.profitCents;
    if (live.length && !money.actualCostKnown) report.allCostsKnown = false;
    for (const brandOrder of live) perBrand.set(brandOrder.brand_slug, (perBrand.get(brandOrder.brand_slug) ?? 0) + 1);
  }
  report.salesCents = report.paidCents - report.refundedCents;
  report.byBrand = [...perBrand.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 8);
  return report;
}

const CHUNK = 100;
const ORDER_LIMIT = 1000;

async function inChunks<T>(table: string, select: string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    out.push(...(await supabaseRest<T[]>(`${table}?order_id=in.(${part.join(",")})&select=${select}`, { noStore: true })));
  }
  return out;
}

/** Paid live orders in a date range, summed up. Test-mode orders are counted separately. */
export async function loadStoreReport(startMs: number, endMs: number): Promise<StoreReport> {
  const start = encodeURIComponent(new Date(startMs).toISOString());
  const end = encodeURIComponent(new Date(endMs).toISOString());
  const [orders, testOrders] = await Promise.all([
    supabaseRest<ReportOrder[]>(
    `orders?status=eq.paid&is_test=eq.false&paid_at=gte.${start}&paid_at=lt.${end}&select=id,total_cents,tax_cents,stripe_fee_cents,is_test,fulfillment_status&order=paid_at.desc&limit=${ORDER_LIMIT}`,
    { noStore: true },
    ),
    supabaseRest<Array<{ id: string }>>(
      `orders?status=eq.paid&is_test=eq.true&paid_at=gte.${start}&paid_at=lt.${end}&select=id&limit=${ORDER_LIMIT}`,
      { noStore: true },
    ),
  ]);
  const ids = orders.map((order) => order.id);
  const [items, brandOrders, refunds] = await Promise.all([
    inChunks<ReportItem>("order_items", "order_id,brand_slug,quantity,street_price_cents,unit_price,brand_price_cents", ids),
    inChunks<ReportBrandOrder>("brand_orders", "order_id,brand_slug,status,brand_shipping_cents,actual_cost_cents", ids),
    inChunks<ReportRefund>("order_refunds", "order_id,amount", ids),
  ]);
  const report = summarizeStoreOrders(orders, items, brandOrders, refunds, orders.length >= ORDER_LIMIT);
  report.testOrders = testOrders.length;
  return report;
}
