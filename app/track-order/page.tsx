import type { Metadata } from "next";
import Link from "next/link";
import { Footer, Header } from "@/components/storefront";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { formatCents } from "@/lib/money";
import { describeBrandOrder, describeOrder } from "@/lib/order-status";
import { getBrandOrders, getOrderByNumber, getOrderEvents, getOrderItems, type BrandOrderRow, type OrderEventRow, type OrderItemRow } from "@/lib/orders";
import { supabaseRest } from "@/lib/supabase-rest";
import "../checkout/checkout.css";

export const metadata: Metadata = {
  title: "Track your order",
  description: "See the latest status, shipment updates and tracking for your Street order.",
  alternates: { canonical: "/track-order" },
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

type SearchParams = { order?: string };

const date = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

const eventLabels: Record<string, string> = {
  created: "Order received",
  paid: "Payment confirmed",
  brand_order_placed: "Order placed with the brand",
  tracking_updated: "Tracking updated",
  shipped: "Package shipped",
  delivered: "Package delivered",
  delayed_note_sent: "Shipping update",
  cancelled: "Order cancelled",
  cancelled_by_buyer: "Cancellation requested",
  refunded: "Refund issued",
  return_requested: "Return requested",
  return_completed: "Return completed",
};

function eventText(event: OrderEventRow): string {
  const detail = event.detail ?? {};
  const brand = typeof detail.brand === "string" ? detail.brand.replace(/[-_]/g, " ") : "";
  if (event.kind === "tracking_updated" && typeof detail.trackingNumber === "string") return `Tracking number added${brand ? ` for ${brand}` : ""}: ${detail.trackingNumber}`;
  if (event.kind === "delayed_note_sent" && typeof detail.message === "string") return detail.message;
  return brand ? `${eventLabels[event.kind]} - ${brand}` : eventLabels[event.kind];
}

function safeTrackingUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch { return null; }
}

export default async function TrackOrderPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const raw = (await searchParams).order ?? "";
  const orderNumber = raw.trim().toUpperCase();
  const searched = raw.trim().length > 0;
  const validNumber = /^ST-\d{4,9}$/.test(orderNumber);
  const found = searched && validNumber ? await getOrderByNumber(orderNumber).catch(() => null) : null;
  const settings = await getCommerceSettings();
  let items: OrderItemRow[] = [];
  let brandOrders: BrandOrderRow[] = [];
  let events: OrderEventRow[] = [];
  if (found) [items, brandOrders, events] = await Promise.all([
    getOrderItems(found.id).catch(() => []),
    getBrandOrders(found.id).catch(() => []),
    getOrderEvents(found.id).catch(() => []),
  ]);
  const progress = found ? describeOrder(found, brandOrders) : null;
  const slugs = found ? [...new Set(items.map((item) => item.brand_slug).filter((slug): slug is string => typeof slug === "string" && /^[a-z0-9-]+$/.test(slug)))] : [];
  const brandNames = new Map<string, string>();
  if (slugs.length) {
    const rows = await supabaseRest<Array<{ slug: string; name: string }>>(`brands?slug=in.(${slugs.join(",")})&select=slug,name`, { noStore: true }).catch(() => []);
    for (const row of rows) brandNames.set(row.slug, row.name);
  }
  const visibleEvents = events.filter((event) => Boolean(eventLabels[event.kind])).slice(0, 20);
  const support = settings.supportEmail;

  return (
    <main>
      <Header />
      <div className="co-shell">
        <div className="co-track">
          <div className="co-track-intro">
            <p className="co-eyebrow">Order support</p>
            <h1>Track your order</h1>
            <p className="co-muted">Enter the order number from your confirmation email. No account or email address needed.</p>
          </div>
          <form className="co-track-form" method="get">
            <label className="co-field" htmlFor="order-number">Order number
              <input id="order-number" name="order" inputMode="text" autoComplete="off" placeholder="ST-10001" defaultValue={searched ? raw : ""} required />
            </label>
            <button className="co-small-button" type="submit">Show order status</button>
          </form>

          {searched && !validNumber ? <p className="co-alert" role="alert">Enter an order number like ST-10001.</p> : null}
          {searched && validNumber && !found ? <div className="co-empty co-track-result"><h2>We could not find that order</h2><p>Check the number in your confirmation email and try again. If you still need help, contact us and we will look into it.</p></div> : null}

          {found && progress ? (
            <div className="co-track-result" aria-live="polite">
              <div className="co-track-header">
                <div><p className="co-eyebrow">Order {found.order_number}</p><h2>{progress.label}</h2><p className="co-muted">Placed {date(found.paid_at ?? found.placed_at)}</p></div>
                <p className="co-status" data-tone={progress.tone}>{progress.label}</p>
              </div>
              {found.is_test ? <p className="co-test" role="note">Test order. No real payment was taken.</p> : null}

              <section className="co-track-card">
                <h3>Latest updates</h3>
                {visibleEvents.length ? <ol className="co-track-timeline">{visibleEvents.map((event) => <li key={event.id}><span className="co-track-dot" aria-hidden="true" /><div><strong>{eventText(event)}</strong><time dateTime={event.at}>{date(event.at)}</time></div></li>)}</ol> : <p className="co-muted">Your order is being prepared. We will add updates here as it moves.</p>}
              </section>

              <section className="co-track-card">
                <h3>Items and shipments</h3>
                {brandOrders.map((brandOrder) => {
                  const brandItems = items.filter((item) => item.brand_slug === brandOrder.brand_slug);
                  const status = describeBrandOrder(brandOrder.status);
                  const trackingUrl = safeTrackingUrl(brandOrder.tracking_url);
                  return <div className="co-track-shipment" key={brandOrder.id}>
                    <div className="co-track-shipment-heading"><strong>{brandNames.get(brandOrder.brand_slug) ?? brandOrder.brand_slug}</strong><span className="co-status" data-tone={status.tone}>{status.label}</span></div>
                    {brandItems.map((item) => <p className="co-muted" key={item.id}>{item.quantity} x {item.title}{item.variant_label ? ` - ${item.variant_label}` : ""}</p>)}
                    {brandOrder.tracking_number ? <p className="co-track-tracking">Tracking: {trackingUrl ? <a href={trackingUrl} target="_blank" rel="noopener noreferrer">{brandOrder.tracking_number}</a> : brandOrder.tracking_number}{brandOrder.tracking_carrier ? ` - ${brandOrder.tracking_carrier}` : ""}</p> : <p className="co-muted">Tracking will appear here as soon as the package ships.</p>}
                  </div>;
                })}
                {!brandOrders.length ? items.map((item) => <p className="co-muted" key={item.id}>{item.quantity} x {item.title}</p>) : null}
                <dl className="co-totals">{found.processing_fee_cents ? <div><dt>Payment processing fee <small>(estimated)</small></dt><dd>{formatCents(found.processing_fee_cents)}</dd></div> : null}<div><dt>Total</dt><dd>{formatCents(found.total_cents)}</dd></div></dl>
              </section>

              <section className="co-track-support"><h3>Need help?</h3><p>We are here to help and respond within 1 to 2 hours.</p><p>{support ? <><a href={`mailto:${support}`}>{support}</a> - </> : null}<Link href="/contact">Contact support</Link></p></section>
            </div>
          ) : null}
        </div>
      </div>
      <Footer />
    </main>
  );
}
