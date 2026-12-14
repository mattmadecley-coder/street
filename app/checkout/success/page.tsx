import type { Metadata } from "next";
import Link from "next/link";
import { Footer, Header } from "@/components/storefront";
import { AccountPrompt } from "@/components/checkout/account-prompt";
import { ClearCartOnSuccess } from "@/components/clear-cart-on-success";
import { PurchaseTracker } from "@/components/purchase-tracker";
import { currentCustomer } from "@/lib/customer-session";
import { formatCents } from "@/lib/money";
import { getOrderByNumber, getOrderEvents, getOrderItems, tokenMatches, type OrderEventRow, type OrderItemRow, type OrderRow } from "@/lib/orders";
import { settlePayment, type SettleResult } from "@/lib/payments";
import "../checkout.css";

export const metadata: Metadata = { title: "Order confirmation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SearchParams = { order?: string; t?: string };

async function settle(order: OrderRow): Promise<SettleResult> {
  if (order.status === "paid") return { state: "paid", order, newlyPaid: false };
  if (!order.stripe_payment_intent_id) return { state: "unknown" };
  try {
    return await settlePayment(order.stripe_payment_intent_id);
  } catch {
    return { state: "unknown" };
  }
}

function confirmationEmailCopy(email: string, events: OrderEventRow[]): string {
  const confirmation = events.find((event) => (event.kind === "email_sent" || event.kind === "email_not_sent") && event.detail?.kind === "confirmed")?.kind;
  if (confirmation === "email_sent") return `We sent a confirmation to ${email}.`;
  if (confirmation === "email_not_sent") return `We could not send the confirmation email to ${email} yet. Save your order number so you can check its status, or contact support if it does not arrive.`;
  return `We will send a confirmation to ${email} shortly. Save your order number so you can check its status any time.`;
}

export default async function CheckoutSuccessPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { order: orderNumber, t: token } = await searchParams;
  const found = orderNumber ? await getOrderByNumber(orderNumber).catch(() => null) : null;
  const order = found && tokenMatches(found, token) ? found : null;

  if (!order) {
    return (
      <main>
        <Header />
        <div className="co-shell">
          <div className="co-empty">
            <h1>We could not find that order</h1>
            <p>The link may be old or incomplete. Check your confirmation email, or sign in to see your orders.</p>
            <Link className="co-button" href="/account">Find my order</Link>
          </div>
        </div>
        <Footer />
      </main>
    );
  }

  const result = await settle(order);
  const current = result.state === "paid" ? result.order : order;
  let items: OrderItemRow[] = [];
  let events: OrderEventRow[] = [];
  if (result.state === "paid") {
    [items, events] = await Promise.all([getOrderItems(order.id).catch(() => []), getOrderEvents(order.id).catch(() => [])]);
  }
  const customer = result.state === "paid" ? await currentCustomer() : null;
  const signedIn = Boolean(customer && customer.email.toLowerCase() === order.email.toLowerCase());

  return (
    <main>
      <Header />
      <div className="co-shell">
        <div className="co-done">
          {result.state === "paid" ? (
            <>
              <ClearCartOnSuccess />
              <PurchaseTracker orderNumber={current.order_number} totalCents={current.total_cents ?? 0} shippingCents={current.shipping_cents ?? 0} itemCount={items.reduce((sum, item) => sum + item.quantity, 0)} test={current.is_test} items={items.map((item) => ({ productId: item.product_id, title: item.title, brandSlug: item.brand_slug, quantity: item.quantity, unitPriceCents: Math.round(Number(item.unit_price) * 100) }))} />
              <h1>Your order is confirmed</h1>
              <p>Order <strong>{current.order_number}</strong>. {confirmationEmailCopy(current.email, events)}</p>
              {current.is_test ? <p className="co-test" role="note">Test order. No real payment was taken.</p> : null}
              <div className="co-done-card">
                <h2>What happens next</h2>
                <p className="co-muted">Your order is confirmed. We will update you with tracking information as soon as it is available. Items from different brands may ship separately.</p>
                {items.map((item) => (
                  <p key={item.id} className="co-muted">
                    {item.quantity} x {item.title}{item.variant_label ? ` (${item.variant_label})` : ""}{item.ship_note ? ` - ${item.ship_note}` : ""}
                  </p>
                ))}
                {current.processing_fee_cents ? <p className="co-muted">Payment processing fee (estimated) {formatCents(current.processing_fee_cents)}</p> : null}
                <p><strong>Total {formatCents(current.total_cents)}</strong></p>
              </div>
              {signedIn ? null : <AccountPrompt email={current.email} orderNumber={current.order_number} token={token ?? ""} />}
              <p><Link href={`/track-order?order=${encodeURIComponent(current.order_number)}`}>Track this order</Link> - <Link href={`/orders/${current.order_number}?t=${encodeURIComponent(token ?? "")}`}>View full order</Link> - <Link href="/catalog">Keep shopping</Link></p>
              <p className="co-muted">Need help? <Link href="/contact">Contact support</Link>. We respond within 1 to 2 hours.</p>
            </>
          ) : result.state === "processing" ? (
            <>
              <h1>We are confirming your payment</h1>
              <p>Your bank is still processing it. We will email {order.email} as soon as it goes through. You do not need to pay again.</p>
              <p><Link href="/catalog">Keep shopping</Link></p>
            </>
          ) : result.state === "failed" ? (
            <>
              <h1>Your payment did not go through</h1>
              <p>{result.message || "Nothing was charged."} Your cart is still saved.</p>
              <p><Link className="co-button" href="/checkout">Try again</Link></p>
            </>
          ) : (
            <>
              <h1>We are confirming your payment</h1>
              <p>This can take a moment. Refresh this page in a few seconds. If you were charged, we will email {order.email}.</p>
            </>
          )}
        </div>
      </div>
      <Footer />
    </main>
  );
}
