import type { Metadata } from "next";
import Link from "next/link";
import { Footer, Header } from "@/components/storefront";
import { OrderActions } from "@/components/orders/order-actions";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { currentCustomer } from "@/lib/customer-session";
import { formatCents } from "@/lib/money";
import { evaluateRequest } from "@/lib/order-requests";
import { describeBrandOrder, describeOrder } from "@/lib/order-status";
import { getBrandOrders, getOrderByNumber, getOrderItems, tokenMatches } from "@/lib/orders";
import { supabaseRest } from "@/lib/supabase-rest";
import "../../checkout/checkout.css";

// The link carries a private token, so it is kept out of search results and not passed on to other sites.
export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "");

export default async function OrderPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> }) {
  const { number } = await params;
  const { t: token } = await searchParams;
  const found = await getOrderByNumber(number).catch(() => null);
  const customer = found ? await currentCustomer() : null;
  const order = found && (tokenMatches(found, token) || (customer && customer.email.toLowerCase() === found.email.toLowerCase())) ? found : null;

  if (!order) {
    return (
      <main>
        <Header />
        <div className="co-shell">
          <div className="co-empty">
            <h1>We could not find that order</h1>
            <p>Open the link from your confirmation email, or sign in with the email you used.</p>
            <Link className="co-button" href="/account">Sign in</Link>
          </div>
        </div>
        <Footer />
      </main>
    );
  }

  const [items, brandOrders, settings] = await Promise.all([getOrderItems(order.id), getBrandOrders(order.id), getCommerceSettings()]);
  const slugs = [...new Set(items.map((item) => item.brand_slug).filter((slug): slug is string => Boolean(slug) && /^[a-z0-9-]+$/.test(slug as string)))];
  const brandNames = new Map<string, string>();
  if (slugs.length) {
    const rows = await supabaseRest<Array<{ slug: string; name: string }>>(`brands?slug=in.(${slugs.join(",")})&select=slug,name`, { noStore: true }).catch(() => []);
    for (const row of rows) brandNames.set(row.slug, row.name);
  }

  const progress = describeOrder(order, brandOrders);
  const cancel = evaluateRequest(order, brandOrders, "cancel", settings.returnDays);
  const ret = evaluateRequest(order, brandOrders, "return", settings.returnDays);
  const address = order.ship_to;

  if (order.status === "pending") {
    return (
      <main>
        <Header />
        <div className="co-shell">
          <div className="co-done">
            <h1>Order {order.order_number}</h1>
            <p>This order has not been paid yet.</p>
            <p><Link className="co-button" href="/checkout">Go to checkout</Link></p>
          </div>
        </div>
        <Footer />
      </main>
    );
  }

  return (
    <main>
      <Header />
      <div className="co-shell">
        <div className="co-done">
          <div>
            <h1>Order {order.order_number}</h1>
            <p className="co-muted">Placed {date(order.paid_at ?? order.placed_at)} · Total {formatCents(order.total_cents)}</p>
          </div>
          {order.is_test ? <p className="co-test" role="note">Test order. No real payment was taken.</p> : null}
          <p className="co-status" data-tone={progress.tone}>{progress.label}</p>

          {slugs.map((slug) => {
            const brandOrder = brandOrders.find((b) => b.brand_slug === slug);
            const status = brandOrder ? describeBrandOrder(brandOrder.status) : null;
            return (
              <div className="co-done-card" key={slug}>
                <h2>From {brandNames.get(slug) ?? slug}{status ? ` · ${status.label}` : ""}</h2>
                {items.filter((item) => item.brand_slug === slug).map((item) => (
                  <p className="co-muted" key={item.id}>
                    {item.quantity} x {item.title}{item.variant_label ? ` (${item.variant_label})` : ""} - {formatCents((item.street_price_cents ?? 0) * item.quantity)}
                    {item.ship_note ? ` - ${item.ship_note}` : ""}
                    {item.customer_note ? ` - Your note: ${item.customer_note}` : ""}
                  </p>
                ))}
                {brandOrder?.tracking_number ? (
                  <p>
                    Tracking: {brandOrder.tracking_url ? <a href={brandOrder.tracking_url} target="_blank" rel="noopener noreferrer">{brandOrder.tracking_number}</a> : brandOrder.tracking_number}
                    {brandOrder.tracking_carrier ? ` (${brandOrder.tracking_carrier})` : ""}
                  </p>
                ) : null}
              </div>
            );
          })}

          <div className="co-done-card">
            <h2>Summary</h2>
            <dl className="co-totals">
              <div><dt>Items</dt><dd>{formatCents(order.subtotal_cents)}</dd></div>
              <div><dt>Shipping</dt><dd>{formatCents(order.shipping_cents, { free: "Free" })}</dd></div>
              {order.tax_cents ? <div><dt>Tax</dt><dd>{formatCents(order.tax_cents)}</dd></div> : null}
              {order.processing_fee_cents ? <div><dt>Payment processing fee <small>(estimated)</small></dt><dd>{formatCents(order.processing_fee_cents)}</dd></div> : null}
              <div className="co-total"><dt>Total</dt><dd>{formatCents(order.total_cents)}</dd></div>
            </dl>
            {address ? (
              <p className="co-muted">
                Ships to {address.name}, {address.line1}{address.line2 ? `, ${address.line2}` : ""}, {address.city}{address.state ? `, ${address.state}` : ""} {address.postalCode}, {address.country}
              </p>
            ) : null}
          </div>

          <OrderActions orderNumber={order.order_number} token={token ?? ""} canCancel={cancel.allowed} canReturn={ret.allowed} returnDays={settings.returnDays} />
          <p className="co-muted">Questions? <Link href="/help">Help</Link> · <Link href="/contact">Contact us</Link></p>
        </div>
      </div>
      <Footer />
    </main>
  );
}
