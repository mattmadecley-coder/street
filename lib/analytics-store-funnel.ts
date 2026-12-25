import { supabaseRest, supabaseRestPage } from "@/lib/supabase-rest";
import { countShippingQuoteDiagnostics, SHIPPING_QUOTE_EVENT_TYPES, type ShippingQuoteDiagnostics } from "@/lib/analytics-shipping-quote";

/**
 * Checkout starts for the shop's own funnel: how many visits and how many people opened Street's checkout.
 * Read straight from the event log (a "checkout_started" is written once per visit to the checkout page).
 */
export type CheckoutStarts = { sessions: number; people: number; events: number };

export const CHECKOUT_PROGRESS_EVENT_TYPES = [
  "checkout_address_completed",
  "checkout_field_progress",
  "checkout_shipping_quoted",
  "checkout_payment_ready",
  "checkout_complete_order_clicked",
  "checkout_submit_clicked",
  "checkout_payment_attempted",
  "checkout_validation_failed",
  "checkout_payment_failed",
] as const;

export type CheckoutProgressEventType = typeof CHECKOUT_PROGRESS_EVENT_TYPES[number];
export type CheckoutProgressStep = { sessions: number; people: number; events: number };
export type CheckoutProgress = { steps: Record<CheckoutProgressEventType, CheckoutProgressStep> };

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

type ProgressRow = { event_type: string | null; anonymous_user_id: string | null; session_id: string | null };

function emptyCheckoutProgress(): CheckoutProgress {
  return {
    steps: Object.fromEntries(CHECKOUT_PROGRESS_EVENT_TYPES.map((type) => [type, { sessions: 0, people: 0, events: 0 }])) as Record<CheckoutProgressEventType, CheckoutProgressStep>,
  };
}

/** Counts each checkout progress event and its distinct sessions/people without retaining any form values. */
export function countCheckoutProgress(rows: ProgressRow[]): CheckoutProgress {
  const progress = emptyCheckoutProgress();
  const sessions = new Map<CheckoutProgressEventType, Set<string>>();
  const people = new Map<CheckoutProgressEventType, Set<string>>();
  for (const type of CHECKOUT_PROGRESS_EVENT_TYPES) {
    sessions.set(type, new Set());
    people.set(type, new Set());
  }
  for (const row of rows) {
    if (!CHECKOUT_PROGRESS_EVENT_TYPES.includes(row.event_type as CheckoutProgressEventType)) continue;
    const type = row.event_type as CheckoutProgressEventType;
    progress.steps[type].events += 1;
    if (row.session_id) sessions.get(type)?.add(row.session_id);
    if (row.anonymous_user_id) people.get(type)?.add(row.anonymous_user_id);
  }
  for (const type of CHECKOUT_PROGRESS_EVENT_TYPES) {
    progress.steps[type].sessions = sessions.get(type)?.size ?? 0;
    progress.steps[type].people = people.get(type)?.size ?? 0;
  }
  return progress;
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

/** Loads the privacy-safe progress events used by the checkout funnel table. */
export async function loadCheckoutProgress(startMs: number, endMs: number): Promise<CheckoutProgress | null> {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return countCheckoutProgress([]);
  const from = new Date(startMs).toISOString();
  const to = new Date(endMs).toISOString();
  const rows: ProgressRow[] = [];
  try {
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
      const page = await supabaseRest<ProgressRow[]>(
        `site_events?select=event_type,anonymous_user_id,session_id&event_type=in.(${CHECKOUT_PROGRESS_EVENT_TYPES.join(",")})&excluded=not.is.true&created_at=gte.${encodeURIComponent(from)}&created_at=lt.${encodeURIComponent(to)}&order=created_at.asc&limit=${PAGE}&offset=${offset}`,
        { noStore: true },
      );
      rows.push(...page);
      if (page.length < PAGE) break;
    }
  } catch (error) {
    console.warn("Street checkout progress unavailable", error instanceof Error ? error.message : error);
    return null;
  }
  return countCheckoutProgress(rows);
}

// Read just the two diagnostic events and only their fixed metadata. Unlike
// the wider analytics dashboard, this query does not fetch any visitor IDs.
export async function loadShippingQuoteDiagnostics(startMs: number, endMs: number): Promise<ShippingQuoteDiagnostics | null> {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return countShippingQuoteDiagnostics([]);
  const from = new Date(startMs).toISOString();
  const to = new Date(endMs).toISOString();
  const rows: { event_type: string; metadata: unknown }[] = [];
  try {
    for (let offset = 0; offset <= MAX_ROWS; offset += PAGE) {
      const { data: page } = await supabaseRestPage<(typeof rows)[number]>(
        `site_events?select=event_type,metadata&event_type=in.(${SHIPPING_QUOTE_EVENT_TYPES.join(",")})&excluded=not.is.true&created_at=gte.${encodeURIComponent(from)}&created_at=lt.${encodeURIComponent(to)}&order=created_at.asc,id.asc`,
        { from: offset, to: offset + PAGE - 1 },
        { noStore: true, count: false },
      );
      rows.push(...page);
      if (rows.length > MAX_ROWS) return null;
      if (page.length < PAGE) return countShippingQuoteDiagnostics(rows);
    }
  } catch {
    console.warn("Street shipping quote diagnostics unavailable");
  }
  return null;
}
