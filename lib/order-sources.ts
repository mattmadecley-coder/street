import { supabaseRest } from "@/lib/supabase-rest";

/** Where paid orders came from, worked out from the campaign tags saved on each order at checkout. */
export type OrderSourceRow = { utm_source?: string | null; utm_medium?: string | null; utm_campaign?: string | null; total_cents?: number | null };

export const UNKNOWN_SOURCE = "Direct or unknown";

const clean = (value: string | null | undefined) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);

/** "instagram / paid social", or just "instagram", or "Direct or unknown" when nothing was tagged. */
export function sourceLabel(row: Pick<OrderSourceRow, "utm_source" | "utm_medium">): string {
  const source = clean(row.utm_source);
  if (!source) return UNKNOWN_SOURCE;
  const medium = clean(row.utm_medium);
  return medium ? `${source} / ${medium}` : source;
}

/** "spring drop", for the order page; null when the order carries no tags at all. */
export function sourceDetail(row: OrderSourceRow): string | null {
  const label = sourceLabel(row);
  const campaign = clean(row.utm_campaign);
  if (label === UNKNOWN_SOURCE && !campaign) return null;
  return campaign ? `${label === UNKNOWN_SOURCE ? "" : `${label} / `}campaign: ${campaign}` : label;
}

export type SourceTotal = { source: string; orders: number; salesCents: number };

export function rollupOrderSources(rows: OrderSourceRow[]): SourceTotal[] {
  const totals = new Map<string, SourceTotal>();
  for (const row of rows) {
    const source = sourceLabel(row);
    const entry = totals.get(source) ?? { source, orders: 0, salesCents: 0 };
    entry.orders += 1;
    entry.salesCents += Math.max(0, Math.round(Number(row.total_cents ?? 0)));
    totals.set(source, entry);
  }
  return [...totals.values()].sort((a, b) => b.salesCents - a.salesCents || b.orders - a.orders || a.source.localeCompare(b.source));
}

/** Paid, non-test orders in the range, grouped by where they came from. null when the orders cannot be read. */
export async function loadOrderSources(startMs: number, endMs: number): Promise<SourceTotal[] | null> {
  try {
    const rows = await supabaseRest<OrderSourceRow[]>(
      `orders?select=utm_source,utm_medium,utm_campaign,total_cents&status=eq.paid&is_test=eq.false&paid_at=gte.${encodeURIComponent(new Date(startMs).toISOString())}&paid_at=lt.${encodeURIComponent(new Date(endMs).toISOString())}&limit=1000`,
      { noStore: true },
    );
    return rollupOrderSources(rows);
  } catch (error) {
    console.error("Street order sources read failed", error);
    return null;
  }
}

export async function loadOrderSource(orderId: string): Promise<OrderSourceRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return null;
  try {
    const rows = await supabaseRest<OrderSourceRow[]>(`orders?id=eq.${orderId}&select=utm_source,utm_medium,utm_campaign&limit=1`, { noStore: true });
    return rows[0] ?? null;
  } catch {
    return null;
  }
}