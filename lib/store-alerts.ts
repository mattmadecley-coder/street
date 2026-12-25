import { supabaseRest } from "@/lib/supabase-rest";
import { loadQueue } from "@/lib/admin-orders-data";
import { isLiveFulfillmentOrder, liveOrderJoinFilter, LIVE_FULFILLMENT_JOIN_FILTER } from "@/lib/order-mode";
import type { Alert } from "@/lib/admin-alert-rules";

/** When an order or a payment problem becomes an alert. */
export const STORE_ALERT_LIMITS = {
  /** A paid order not yet placed with the brand after this long is late. */
  stuckHours: 24,
  /** After this long it is urgent. */
  stuckCriticalHours: 72,
  /** Failed card attempts in the last day. */
  paymentFailures: 3,
  /** Refunds in the last day, by number or by money. */
  refundCount: 3,
  refundCents: 30_000,
} as const;

export type StoreAlertInput = {
  /** Brand parts still waiting to be bought, paid more than `stuckHours` ago. */
  stuckOrders: number;
  oldestStuckHours: number | null;
  /** Brand parts you flagged as needing a decision. */
  needsAttention: number;
  /** Paid items whose brand price has changed since the order. */
  priceChanged: number;
  /** Paid items that now show as sold out at the brand. */
  soldOut: number;
  paymentFailures: number;
  disputes: number;
  refunds24h: number;
  refundCents24h: number;
  unavailable: boolean;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const howLong = (hours: number) => (hours >= 48 ? `${Math.floor(hours / 24)} days` : `${Math.max(1, Math.floor(hours))} hours`);

/** Turns the order numbers into alerts for the admin bell and the Home page. Pure, so it is easy to test. */
export function evaluateStoreAlerts(input: StoreAlertInput): Alert[] {
  const limits = STORE_ALERT_LIMITS;
  const alerts: Alert[] = [];
  if (input.disputes > 0) {
    alerts.push({ key: "chargeback", severity: "critical", title: `${plural(input.disputes, "chargeback")} opened`, detail: "A shopper disputed a payment with their bank. Answer it in Stripe before the deadline, and hold the order if it has not been placed yet.", href: "/admin/orders?view=all", action: "Open orders" });
  }
  if (input.soldOut > 0) {
    alerts.push({ key: "sold-out-after-payment", severity: "critical", title: `${plural(input.soldOut, "paid item")} sold out at the brand`, detail: "Check the brand before placing. If it is gone, cancel that part of the order and refund the shopper.", href: "/admin/orders", action: "Open queue" });
  }
  if (input.priceChanged > 0) {
    alerts.push({ key: "brand-price-changed", severity: "warning", title: `${plural(input.priceChanged, "paid item")} changed price at the brand`, detail: "The brand price is not what it was when the shopper paid. Check your margin before placing.", href: "/admin/orders", action: "Open queue" });
  }
  if (input.stuckOrders > 0) {
    const old = input.oldestStuckHours ?? limits.stuckHours;
    alerts.push({ key: "orders-stuck", severity: old >= limits.stuckCriticalHours ? "critical" : "warning", title: `${plural(input.stuckOrders, "order")} waiting more than ${limits.stuckHours} hours`, detail: `Paid but not placed with the brand yet. The oldest has waited ${howLong(old)}.`, href: "/admin/orders", action: "Open queue" });
  }
  if (input.needsAttention > 0) {
    alerts.push({ key: "orders-need-attention", severity: "warning", title: `${plural(input.needsAttention, "brand order")} flagged for a decision`, detail: "You marked these as needing a look.", href: "/admin/orders", action: "Open queue" });
  }
  if (input.paymentFailures >= limits.paymentFailures) {
    alerts.push({ key: "payment-failures", severity: "warning", title: `${plural(input.paymentFailures, "card payment")} failed today`, detail: "Several attempts failed in the last day. Check Stripe in case something is wrong with checkout.", href: "/admin/orders?view=unpaid", action: "See unpaid orders" });
  }
  if (input.refunds24h >= limits.refundCount || input.refundCents24h >= limits.refundCents) {
    alerts.push({ key: "refund-spike", severity: "warning", title: `${plural(input.refunds24h, "refund")} in the last day`, detail: `About $${Math.round(input.refundCents24h / 100).toLocaleString()} went back to shoppers. More than usual, so it is worth a look.`, href: "/admin/orders?view=all", action: "Open orders" });
  }
  if (input.unavailable) {
    alerts.push({ key: "store-data-unavailable", severity: "warning", title: "Some order alerts could not be checked", detail: "The database did not answer for part of the order checks, so this is not an all-clear. Reload in a minute.", href: "/admin/alerts", action: "Reload alerts" });
  }
  return alerts;
}

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const;

/** Adds the order alerts to the analytics alerts. The "all clear" note goes away once anything else is shown. */
export function mergeStoreAlerts(analytics: Alert[], store: Alert[]): Alert[] {
  if (!store.length) return analytics;
  return [...analytics.filter((alert) => alert.key !== "all-clear"), ...store].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

const iso = (ms: number) => encodeURIComponent(new Date(ms).toISOString());

/** Reads the order tables. Anything that cannot be read is counted as unavailable, never as zero. */
export async function loadStoreAlertInput(nowMs: number): Promise<StoreAlertInput> {
  const dayAgo = nowMs - 24 * 3_600_000;
  const stuckBefore = nowMs - STORE_ALERT_LIMITS.stuckHours * 3_600_000;
  let unavailable = false;
  const safe = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      console.error("Street store alert read failed", error);
      unavailable = true;
      return fallback;
    }
  };

  const [waiting, flagged, failures, disputes, refunds, queue] = await Promise.all([
    safe(() => supabaseRest<Array<{ orders: { paid_at: string | null } | null }>>(`brand_orders?status=in.(queued,needs_attention)&select=orders!inner(paid_at)&limit=500&${LIVE_FULFILLMENT_JOIN_FILTER}`, { noStore: true }), []),
    safe(() => supabaseRest<Array<{ id: string }>>(`brand_orders?status=eq.needs_attention&select=id,orders!inner(id)&limit=500&${LIVE_FULFILLMENT_JOIN_FILTER}`, { noStore: true }), []),
    safe(() => supabaseRest<Array<{ id: number }>>(`order_events?kind=eq.payment_failed&at=gte.${iso(dayAgo)}&select=id,orders!inner(id)&limit=500&${liveOrderJoinFilter()}`, { noStore: true }), []),
    safe(() => supabaseRest<Array<{ id: number }>>(`order_events?kind=eq.dispute_opened&at=gte.${iso(nowMs - 30 * 86_400_000)}&select=id,orders!inner(id)&limit=100&${liveOrderJoinFilter()}`, { noStore: true }), []),
    safe(() => supabaseRest<Array<{ amount: string | number }>>(`order_refunds?refunded_at=gte.${iso(dayAgo)}&select=amount,orders!inner(id)&limit=500&${liveOrderJoinFilter()}`, { noStore: true }), []),
    safe(() => loadQueue(), []),
  ]);

  const paidTimes = waiting.map((row) => (row.orders?.paid_at ? new Date(row.orders.paid_at).getTime() : NaN)).filter((ms) => Number.isFinite(ms));
  const late = paidTimes.filter((ms) => ms < stuckBefore);
  let priceChanged = 0;
  let soldOut = 0;
  for (const group of queue) {
    for (const entry of group.toBuy) {
      if (!isLiveFulfillmentOrder(entry.order)) continue;
      if (entry.items.some((item) => item.soldOutAtSync)) soldOut += 1;
      else if (entry.items.some((item) => item.currentBrandPriceCents !== null && item.brand_price_cents !== null && item.currentBrandPriceCents !== item.brand_price_cents)) priceChanged += 1;
    }
  }

  return {
    stuckOrders: late.length,
    oldestStuckHours: late.length ? (nowMs - Math.min(...late)) / 3_600_000 : null,
    needsAttention: flagged.length,
    priceChanged,
    soldOut,
    paymentFailures: failures.length,
    disputes: disputes.length,
    refunds24h: refunds.length,
    refundCents24h: refunds.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0),
    unavailable,
  };
}

export async function computeStoreAlerts(nowMs: number): Promise<Alert[]> {
  return evaluateStoreAlerts(await loadStoreAlertInput(nowMs));
}
