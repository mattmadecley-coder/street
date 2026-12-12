/**
 * Plain-words order progress for shoppers. The database has finer steps than a shopper needs, so several
 * of them share one word ("Getting ready" covers waiting in our queue and being bought from the brand).
 */
export type Progress = { label: string; step: 1 | 2 | 3 | 4 | 0; tone: "neutral" | "good" | "warn" | "bad" };

export function describeBrandOrder(status: string): Progress {
  switch (status) {
    case "awaiting_payment": return { label: "Waiting for payment", step: 0, tone: "neutral" };
    case "queued": return { label: "Getting ready", step: 1, tone: "neutral" };
    case "placed": return { label: "Ordered from the brand", step: 2, tone: "neutral" };
    case "shipped": return { label: "Shipped", step: 3, tone: "good" };
    case "delivered": return { label: "Delivered", step: 4, tone: "good" };
    case "cancelled": return { label: "Cancelled", step: 0, tone: "bad" };
    default: return { label: "We are looking into it", step: 1, tone: "warn" };
  }
}

export function describeOrder(order: { status: string; fulfillment_status: string }, brandOrders: Array<{ status: string }>): Progress {
  if (order.status === "pending") return { label: "Waiting for payment", step: 0, tone: "neutral" };
  if (order.status === "cancelled") return { label: "Not completed", step: 0, tone: "bad" };
  switch (order.fulfillment_status) {
    case "cancelled": return { label: "Cancelled and refunded", step: 0, tone: "bad" };
    case "returned": return { label: "Returned and refunded", step: 0, tone: "neutral" };
    case "return_requested": return { label: "Return requested", step: 0, tone: "warn" };
    case "needs_attention": return { label: "We are looking into it", step: 1, tone: "warn" };
    default: break;
  }
  if (!brandOrders.length) return { label: "Getting ready", step: 1, tone: "neutral" };
  const steps = brandOrders.map((b) => describeBrandOrder(b.status));
  if (steps.every((s) => s.step === 4)) return { label: "Delivered", step: 4, tone: "good" };
  if (steps.every((s) => s.step >= 3)) return { label: "Shipped", step: 3, tone: "good" };
  if (steps.some((s) => s.step >= 3)) return { label: "Partly shipped", step: 3, tone: "good" };
  if (steps.some((s) => s.step === 2)) return { label: "Ordered from the brand", step: 2, tone: "neutral" };
  return { label: "Getting ready", step: 1, tone: "neutral" };
}
