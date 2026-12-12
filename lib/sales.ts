import { hasSupabaseCatalog, supabaseRest } from "@/lib/supabase-rest";

/**
 * Sales metrics (gross / net sales, orders, AOV, refunds, cancellations, new vs returning customers, product
 * performance) read from the orders tables through the SQL function sales_summary. Street has no real orders
 * yet (shoppers check out on each brand's site), so every number is zero until orders are recorded. Test orders
 * (is_test) never count unless asked for.
 */
export type SalesSummary = {
  orders: number;
  grossSales: number;
  discounts: number;
  returns: number;
  netSales: number;
  shipping: number;
  taxes: number;
  totalSales: number;
  averageOrderValue: number;
  units: number;
  cancelledOrders: number;
  cancelledValue: number;
  refundedOrders: number;
  newCustomers: number;
  returningCustomers: number;
  ordersWithoutCustomer: number;
  testOrdersIncluded: boolean;
  trend: Array<{ day: string; orders: number; gross: number; discounts: number; returns: number; net: number }>;
  topProducts: Array<{ key: string; title: string; brand: string; units: number; orders: number; revenue: number }>;
  topBrands: Array<{ brand: string; units: number; orders: number; revenue: number }>;
};

export const EMPTY_SALES: SalesSummary = {
  orders: 0, grossSales: 0, discounts: 0, returns: 0, netSales: 0, shipping: 0, taxes: 0, totalSales: 0, averageOrderValue: 0, units: 0,
  cancelledOrders: 0, cancelledValue: 0, refundedOrders: 0, newCustomers: 0, returningCustomers: 0, ordersWithoutCustomer: 0,
  testOrdersIncluded: false, trend: [], topProducts: [], topBrands: [],
};

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Maps the SQL function's JSON (numerics arrive as numbers or strings) onto SalesSummary. Exported for tests. */
export function mapSales(raw: Record<string, unknown> | null | undefined): SalesSummary {
  if (!raw) return EMPTY_SALES;
  const list = (value: unknown) => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);
  return {
    orders: num(raw.orders), grossSales: num(raw.grossSales), discounts: num(raw.discounts), returns: num(raw.returns), netSales: num(raw.netSales),
    shipping: num(raw.shipping), taxes: num(raw.taxes), totalSales: num(raw.totalSales), averageOrderValue: num(raw.averageOrderValue), units: num(raw.units),
    cancelledOrders: num(raw.cancelledOrders), cancelledValue: num(raw.cancelledValue), refundedOrders: num(raw.refundedOrders),
    newCustomers: num(raw.newCustomers), returningCustomers: num(raw.returningCustomers), ordersWithoutCustomer: num(raw.ordersWithoutCustomer),
    testOrdersIncluded: Boolean(raw.testOrdersIncluded),
    trend: list(raw.trend).map((row) => ({ day: String(row.day ?? ""), orders: num(row.orders), gross: num(row.gross), discounts: num(row.discounts), returns: num(row.returns), net: num(row.net) })),
    topProducts: list(raw.topProducts).map((row) => ({ key: String(row.key ?? ""), title: String(row.title ?? ""), brand: String(row.brand ?? ""), units: num(row.units), orders: num(row.orders), revenue: num(row.revenue) })),
    topBrands: list(raw.topBrands).map((row) => ({ brand: String(row.brand ?? ""), units: num(row.units), orders: num(row.orders), revenue: num(row.revenue) })),
  };
}

export type SalesMode = "presale" | "live";

/** "live" once any real (non-test) order exists; otherwise the pre-sale estimates stay primary. */
export function salesMode(hasLiveOrders: boolean | null): SalesMode {
  return hasLiveOrders ? "live" : "presale";
}

export type CheckoutFunnel = {
  sessions: number;
  addToCartEvents: number;
  checkoutsInitiated: number;
  ordersCompleted: number;
  /** orders / sessions, or null with no sessions. */
  conversionRate: number | null;
  /** orders / checkouts initiated, or null when nothing was initiated or no orders exist yet. */
  checkoutCompletionRate: number | null;
  /** 1 - completion rate (never below 0), or null when completion is null. */
  checkoutAbandonmentRate: number | null;
};

/**
 * Checkout funnel. Street only observes a shopper starting checkout (the click-out); completions come from
 * recorded orders, which may include orders that did not start on Street, so the completion rate can exceed 100%
 * and is capped for display. With no orders recorded the completion and abandonment rates are null (unknown),
 * never 0% or 100%.
 */
export function checkoutFunnel(input: { sessions: number; bagAdds: number; checkoutClicks: number }, orders: number): CheckoutFunnel {
  const completion = input.checkoutClicks > 0 && orders > 0 ? Math.min(1, orders / input.checkoutClicks) : null;
  return {
    sessions: input.sessions,
    addToCartEvents: input.bagAdds,
    checkoutsInitiated: input.checkoutClicks,
    ordersCompleted: orders,
    conversionRate: input.sessions > 0 ? orders / input.sessions : null,
    checkoutCompletionRate: completion,
    checkoutAbandonmentRate: completion === null ? null : Math.max(0, 1 - completion),
  };
}

const modeCache: { at: number; value: boolean | null } = { at: 0, value: null };
const MODE_TTL_MS = 60_000;

/** Whether any real order exists. Null when the orders tables are missing or unreadable (callers treat that as pre-sale). */
export async function hasLiveOrders(nowMs = Date.now()): Promise<boolean | null> {
  if (!hasSupabaseCatalog()) return null;
  if (modeCache.at && nowMs - modeCache.at < MODE_TTL_MS) return modeCache.value;
  let value: boolean | null = null;
  try {
    value = Boolean(await supabaseRest<boolean>("rpc/sales_has_live_orders", { method: "POST", body: {}, noStore: true }));
  } catch (error) {
    console.warn("Street sales mode unavailable (orders tables not deployed?)", error instanceof Error ? error.message : error);
  }
  modeCache.at = nowMs;
  modeCache.value = value;
  return value;
}

export async function loadSales(timeZone: string, fromDay: string, toDay: string, includeTest = false): Promise<SalesSummary | null> {
  if (!hasSupabaseCatalog()) return null;
  try {
    const raw = await supabaseRest<Record<string, unknown>>("rpc/sales_summary", { method: "POST", body: { p_tz: timeZone, p_from: fromDay, p_to: toDay, p_include_test: includeTest }, noStore: true });
    return mapSales(raw);
  } catch (error) {
    console.warn("Street sales summary unavailable", error instanceof Error ? error.message : error);
    return null;
  }
}

/** Sales for a range, or null while there are no real orders (so pre-sale pages stay unchanged and cost one cached query). */
export async function loadLiveSalesForRange(range: { timeZone: string; startDateInput: string; endDateInput: string }): Promise<SalesSummary | null> {
  if (salesMode(await hasLiveOrders()) !== "live") return null;
  return loadSales(range.timeZone, range.startDateInput, range.endDateInput);
}

/** Current time for server pages (kept here so page components stay pure for the linter). */
export function currentMs(): number {
  return Date.now();
}
