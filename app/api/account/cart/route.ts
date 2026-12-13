import { currentCustomer } from "@/lib/customer-session";
import { supabaseRest } from "@/lib/supabase-rest";
import { validCart } from "@/lib/cart-sync";

export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET() {
  const customer = await currentCustomer();
  if (!customer) return reply(null, 401);
  const [row] = await supabaseRest<{ cart_revision: number; cart_items: unknown }[]>(
    `customers?id=eq.${customer.id}&select=cart_revision,cart_items`, { noStore: true });
  if (!row || !validCart(row.cart_items)) return reply(null, 503);
  return reply({ owner: customer.id, revision: row.cart_revision, items: row.cart_items });
}

export async function PUT(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type") !== "application/json") return reply(null, 403);
  const customer = await currentCustomer();
  if (!customer) return reply(null, 401);
  const raw = await request.text();
  if (raw.length > 256000) return reply(null, 413);
  let data;
  try { data = JSON.parse(raw); } catch { return reply(null, 400); }
  if (data?.owner !== customer.id) return reply(null, 409);
  if (!Number.isSafeInteger(data.revision) || data.revision < 0 || !validCart(data.items)) return reply(null, 400);
  // Display data only. Checkout continues to look up prices and stock on the server.
  const rows = await supabaseRest<{ cart_revision: number }[]>(
    `customers?id=eq.${customer.id}&cart_revision=eq.${data.revision}&select=cart_revision`,
    { method: "PATCH", noStore: true, body: { cart_items: data.items, cart_revision: data.revision + 1 } });
  return rows.length ? reply({ revision: rows[0].cart_revision }) : reply(null, 409);
}
