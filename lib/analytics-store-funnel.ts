import { supabaseRest } from "@/lib/supabase-rest";

/**
 * Checkout starts for the shop's own funnel: how many visits and how many people opened Street's checkout.
 * Read straight from the event log (a "checkout_started" is written once per visit to the checkout page).
 */
export type CheckoutStarts = { sessions: number; people: number; events: number };

type StartRow = { anonymous_user_id: string | null; session_id: string | null };

/** Pure counting step, kept apart so it can be tested. */
export function countCheckoutStarts(rows: StartRow[]): CheckoutStarts {
  const sessions = new Set<string>();
  const people = new Set<string>();
  for (const row of rows) {
    if (row.session_id) sessions.add(row.session_id);
    if (row.anonymous_user_id) people.add(row.anonymous_user_id);
  }
  return { sessions: sessions.size, people: people.size, events: rows.length };
}

const PAGE = 1000;
const MAX_ROWS = 10_000;

/** Null when the event log cannot be read, so callers can say "unknown" instead of showing a false zero. */
export async function loadCheckoutStarts(startMs: number, endMs: number): Promise<CheckoutStarts | null> {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return countCheckoutStarts([]);
  const from = new Date(startMs).toISOString();
  const to = new Date(endMs).toISOString();
  const rows: StartRow[] = [];
  try {
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
      const page = await supabaseRest<StartRow[]>(
        `site_events?select=anonymous_user_id,session_id&event_type=eq.checkout_started&excluded=not.is.true&created_at=gte.${encodeURIComponent(from)}&created_at=lt.${encodeURIComponent(to)}&order=created_at.asc&limit=${PAGE}&offset=${offset}`,
        { noStore: true },
      );
      rows.push(...page);
      if (page.length < PAGE) break;
    }
  } catch (error) {
    console.warn("Street checkout starts unavailable", error instanceof Error ? error.message : error);
    return null;
  }
  return countCheckoutStarts(rows);
}
