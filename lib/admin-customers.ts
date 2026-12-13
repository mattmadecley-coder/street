import { supabaseRest } from "@/lib/supabase-rest";

export type CustomerOrderRow = { email: string | null; total_cents: number | null; paid_at: string | null; is_test: boolean | null };

export type CustomerSummary = {
  email: string;
  orders: number;
  /** Total paid, before refunds. */
  paidCents: number;
  lastOrderAt: string | null;
  hasAccount: boolean;
  testOnly: boolean;
};

/** One line per buyer (guests included), newest buyers first. Pure, so it is easy to test. */
export function summarizeCustomers(orders: CustomerOrderRow[], accountEmails: Set<string>): CustomerSummary[] {
  const byEmail = new Map<string, CustomerSummary & { realOrders: number }>();
  for (const order of orders) {
    const email = (order.email ?? "").trim().toLowerCase();
    if (!email) continue;
    const entry = byEmail.get(email) ?? { email, orders: 0, paidCents: 0, lastOrderAt: null, hasAccount: accountEmails.has(email), testOnly: true, realOrders: 0 };
    entry.orders += 1;
    entry.paidCents += order.total_cents ?? 0;
    if (!order.is_test) entry.realOrders += 1;
    if (order.paid_at && (!entry.lastOrderAt || order.paid_at > entry.lastOrderAt)) entry.lastOrderAt = order.paid_at;
    byEmail.set(email, entry);
  }
  return [...byEmail.values()]
    .map(({ realOrders, ...entry }) => ({ ...entry, testOnly: realOrders === 0 }))
    .sort((a, b) => (b.lastOrderAt ?? "").localeCompare(a.lastOrderAt ?? "") || a.email.localeCompare(b.email));
}

/** Keeps only characters that can be in an email, so a search can not change the query. */
export function safeEmailSearch(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9@._+\-]/g, "").slice(0, 80);
}

export type CustomerList = { customers: CustomerSummary[]; accounts: number; truncated: boolean };

const ORDER_LIMIT = 2000;

/** Everyone who has paid, from the paid orders. */
export async function listCustomers(search = ""): Promise<CustomerList> {
  const term = safeEmailSearch(search);
  const filter = term ? `&email=ilike.*${encodeURIComponent(term)}*` : "";
  const [orders, accounts] = await Promise.all([
    supabaseRest<CustomerOrderRow[]>(`orders?status=eq.paid&select=email,total_cents,paid_at,is_test${filter}&order=paid_at.desc&limit=${ORDER_LIMIT}`, { noStore: true }),
    supabaseRest<Array<{ email: string }>>("customers?select=email&limit=5000", { noStore: true }).catch(() => []),
  ]);
  const accountEmails = new Set(accounts.map((row) => row.email.trim().toLowerCase()));
  return { customers: summarizeCustomers(orders, accountEmails), accounts: accounts.length, truncated: orders.length >= ORDER_LIMIT };
}
