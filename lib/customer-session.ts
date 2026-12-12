import { cookies } from "next/headers";
import { supabaseRest } from "@/lib/supabase-rest";
import type { Customer } from "@/lib/orders";
import { CUSTOMER_COOKIE, hashToken } from "@/lib/customer-auth";

/** The signed-in shopper for this request, or null. Safe to call from any server component or route. */
export async function currentCustomer(): Promise<Customer | null> {
  try {
    const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
    if (!token) return null;
    const rows = await supabaseRest<Array<{ expires_at: string; customers: Customer | null }>>(
      `customer_sessions?token_hash=eq.${hashToken(token)}&select=expires_at,customers(id,email,name)&limit=1`,
      { noStore: true },
    );
    const row = rows[0];
    if (!row || !row.customers || Date.parse(row.expires_at) < Date.now()) return null;
    return row.customers;
  } catch {
    return null;
  }
}

export async function endSession(): Promise<void> {
  const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  if (token) await supabaseRest(`customer_sessions?token_hash=eq.${hashToken(token)}`, { method: "DELETE", prefer: "return=minimal", noStore: true }).catch(() => undefined);
}