import { isStagingSite } from "@/lib/site-env";

/** Both persisted Stripe mode and app test flag must agree before an order is operational. */
export type OrderMode = { is_test?: boolean | null; stripe_livemode?: boolean | null };
export const LIVE_ORDER_FILTER = "is_test=eq.false&stripe_livemode=eq.true";
export const NONLIVE_ORDER_FILTER = "or=(is_test.neq.false,stripe_livemode.neq.true,is_test.is.null,stripe_livemode.is.null)";
export function isLiveOrder(order: OrderMode): boolean {
  return order.is_test === false && order.stripe_livemode === true;
}
export function liveOrderJoinFilter(alias = "orders"): string {
  return LIVE_ORDER_FILTER.split("&").map((clause) => alias + "." + clause).join("&");
}
export const PAID_LIVE_ORDER_JOIN_FILTER = liveOrderJoinFilter() + "&orders.status=eq.paid";
export const LIVE_FULFILLMENT_JOIN_FILTER = PAID_LIVE_ORDER_JOIN_FILTER + "&orders.fulfillment_status=not.in.(cancelled,returned)";
export function isLiveFulfillmentOrder(order: OrderMode & { status?: string; fulfillment_status?: string }): boolean {
  return isLiveOrder(order) && order.status === "paid" && order.fulfillment_status !== "cancelled" && order.fulfillment_status !== "returned";
}

/** Production never acts on a test or ambiguous order. Staging can simulate
 * only explicitly consistent test orders; it may not act on live orders. */
export function canManageOrderFulfillment(order: OrderMode): boolean {
  return isStagingSite() ? order.is_test === true && order.stripe_livemode === false : isLiveOrder(order);
}