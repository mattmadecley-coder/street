import type { Metadata } from "next";
import Link from "next/link";
import { Footer, Header } from "@/components/storefront";
import { SignInForm, SignOutButton } from "@/components/account/sign-in-form";
import { currentCustomer } from "@/lib/customer-session";
import { formatCents } from "@/lib/money";
import { describeOrder } from "@/lib/order-status";
import { supabaseRest } from "@/lib/supabase-rest";
import "../checkout/checkout.css";

export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type ListedOrder = { id: string; order_number: string; placed_at: string; paid_at: string | null; total_cents: number | null; status: string; fulfillment_status: string; is_test: boolean; access_token: string | null };

export default async function AccountPage() {
  const customer = await currentCustomer();
  if (!customer) {
    return (
      <main>
        <Header />
        <div className="co-shell">
          <div className="co-done">
            <h1>Your orders</h1>
            <p>Enter your email and we will send a code. No password needed.</p>
            <SignInForm />
          </div>
        </div>
        <Footer />
      </main>
    );
  }

  // Orders placed with this email (as a guest or signed in), newest first. Unpaid attempts are not listed.
  const orders = await supabaseRest<ListedOrder[]>(
    `orders?email=eq.${encodeURIComponent(customer.email)}&status=eq.paid&select=id,order_number,placed_at,paid_at,total_cents,status,fulfillment_status,is_test,access_token&order=placed_at.desc&limit=50`,
    { noStore: true },
  ).catch(() => []);
  const brandStatuses = orders.length
    ? await supabaseRest<Array<{ order_id: string; status: string }>>(`brand_orders?order_id=in.(${orders.map((o) => o.id).join(",")})&select=order_id,status`, { noStore: true }).catch(() => [])
    : [];

  return (
    <main>
      <Header />
      <div className="co-shell">
        <div className="co-done">
          <div>
            <h1>Your orders</h1>
            <p className="co-muted">Signed in as {customer.email} · <SignOutButton /></p>
          </div>
          {orders.length === 0 ? (
            <div className="co-done-card">
              <p>No orders yet.</p>
              <Link className="co-button" href="/catalog">Start shopping</Link>
            </div>
          ) : (
            orders.map((order) => {
              const progress = describeOrder(order, brandStatuses.filter((b) => b.order_id === order.id));
              return (
                <Link className="co-done-card co-order-link" key={order.id} href={`/orders/${order.order_number}`}>
                  <h2>{order.order_number}{order.is_test ? " (test)" : ""}</h2>
                  <p className="co-muted">{new Date(order.paid_at ?? order.placed_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })} · {formatCents(order.total_cents)}</p>
                  <p className="co-status" data-tone={progress.tone}>{progress.label}</p>
                </Link>
              );
            })
          )}
        </div>
      </div>
      <Footer />
    </main>
  );
}
