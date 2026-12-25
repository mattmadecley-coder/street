/** First-party shipping quote diagnostics. Only fixed outcomes and bounded elapsed time are accepted. */
export const SHIPPING_QUOTE_EVENT_TYPES = ["checkout_shipping_quote_requested", "checkout_shipping_quote_result"] as const;
export const SHIPPING_QUOTE_OUTCOMES = ["quoted", "fallback", "unavailable", "cart_issue", "network_error", "http_error", "timeout"] as const;
export type ShippingQuoteEventType = typeof SHIPPING_QUOTE_EVENT_TYPES[number];
export type ShippingQuoteOutcome = typeof SHIPPING_QUOTE_OUTCOMES[number];
export const MAX_SHIPPING_QUOTE_DURATION_MS = 120_000;

export function isShippingQuoteEvent(eventType: string): eventType is ShippingQuoteEventType {
  return (SHIPPING_QUOTE_EVENT_TYPES as readonly string[]).includes(eventType);
}

/** Invalid results are not ingested. Extra fields are never stored, including any address or attribution. */
export function shippingQuoteMetadata(eventType: ShippingQuoteEventType, metadata: unknown): Record<string, unknown> | null {
  if (eventType === "checkout_shipping_quote_requested") return {};
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const { outcome, durationMs } = metadata as Record<string, unknown>;
  if (typeof outcome !== "string" || !(SHIPPING_QUOTE_OUTCOMES as readonly string[]).includes(outcome)) return null;
  if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 0 || durationMs > MAX_SHIPPING_QUOTE_DURATION_MS) return null;
  return { outcome, durationMs };
}

export type ShippingQuoteDiagnostics = {
  requests: number;
  results: number;
  outcomes: Record<ShippingQuoteOutcome, number>;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
};

/** Requests without a recorded result are not counted as failures. No individual identifiers are read. */
export function countShippingQuoteDiagnostics(rows: { event_type: string; metadata: unknown }[]): ShippingQuoteDiagnostics {
  const outcomes = Object.fromEntries(SHIPPING_QUOTE_OUTCOMES.map(outcome => [outcome, 0])) as Record<ShippingQuoteOutcome, number>;
  const durations: number[] = [];
  let requests = 0;
  for (const row of rows) {
    if (row.event_type === "checkout_shipping_quote_requested") {
      requests += 1;
    } else if (row.event_type === "checkout_shipping_quote_result") {
      const result = shippingQuoteMetadata(row.event_type, row.metadata);
      if (!result) continue;
      outcomes[result.outcome as ShippingQuoteOutcome] += 1;
      durations.push(result.durationMs as number);
    }
  }
  durations.sort((a, b) => a - b);
  return {
    requests,
    results: durations.length,
    outcomes,
    avgDurationMs: durations.length ? Math.round(durations.reduce((sum, duration) => sum + duration, 0) / durations.length) : null,
    p95DurationMs: durations.length ? durations[Math.ceil(durations.length * 0.95) - 1] : null,
  };
}
