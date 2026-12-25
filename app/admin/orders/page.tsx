import { isLiveOrder, canManageOrderFulfillment } from "@/lib/order-mode";
import Link from "next/link";
import { redirect } from "next/navigation";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, EmptyState, PageHeader, Tabs } from "@/components/admin/ui";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { ORDER_VIEWS, adminLabel, countWork, formatAddress, listOrders, loadQueue, type OrderView, type QueueEntry } from "@/lib/admin-orders-data";
import { formatCents } from "@/lib/money";
import { describeOrder } from "@/lib/order-status";
import { BrandOrderControls } from "./brand-order-controls";
import o from "./orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orders" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

function pickView(raw: string | undefined): OrderView {
  return ORDER_VIEWS.some((v) => v.id === raw) ? (raw as OrderView) : "queue";
}

function QueueCard({ entry, returnTo }: { entry: QueueEntry; returnTo: string }) {
  const { brandOrder, order, items } = entry;
  const expected = items.reduce((sum, i) => sum + (i.brand_price_cents ?? 0) * i.quantity, 0) + brandOrder.brand_shipping_cents;
  const noted = items.filter((i) => i.customer_note);
  return (
    <article className={o.card}>
      <div className={o.cardHead}>
        <strong><Link href={`/admin/orders/${order.id}`}>{order.order_number}</Link></strong>
        {order.is_test ? <Badge tone="warn">Test order</Badge> : null}
        {brandOrder.status === "needs_attention" ? <Badge tone="danger">Needs attention</Badge> : null}
        {order.ship_to && order.ship_to.country !== "US" ? <Badge tone="info">Ships to {order.ship_to.country}</Badge> : null}
        <span className={o.muted}>Paid {when(order.paid_at)}</span>
      </div>
      <div className={o.cols}>
        <div style={{ display: "grid", gap: 10 }}>
          <table className={o.items}>
            <thead><tr><th>Item</th><th className={o.num}>Qty</th><th className={o.num}>Brand price</th><th>Check</th></tr></thead>
            <tbody>
              {items.map((item) => {
                const changed = item.currentBrandPriceCents !== null && item.brand_price_cents !== null && item.currentBrandPriceCents !== item.brand_price_cents;
                return (
                  <tr key={item.id}>
                    <td>
                      {item.source_url ? <a href={item.source_url} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}
                      {item.variant_label ? <div className={o.muted}>{item.variant_label}</div> : <div className={o.warn}>No size on this item</div>}
                      {item.fulfillment_type && item.fulfillment_type !== "in_stock" ? <div className={o.muted}>{item.ship_note ?? item.fulfillment_type}</div> : null}
                    </td>
                    <td className={o.num}>{item.quantity}</td>
                    <td className={o.num}>{formatCents(item.brand_price_cents)}</td>
                    <td>
                      {item.soldOutAtSync ? <div className={o.bad}>Sold out at last sync</div> : null}
                      {changed ? <div className={o.warn}>Now {formatCents(item.currentBrandPriceCents)}</div> : null}
                      {!item.soldOutAtSync && !changed ? <span className={o.muted}>OK</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {noted.map((item) => <div className={o.note} key={item.id}><strong>Buyer&rsquo;s note on {item.title}:</strong> {item.customer_note}</div>)}
          {order.customer_note ? <div className={o.note}><strong>Buyer&rsquo;s order note:</strong> {order.customer_note}</div> : null}
          <p className={o.muted}>Expect to pay the brand about {formatCents(expected)} (items plus {formatCents(brandOrder.brand_shipping_cents)} shipping{brandOrder.shipping_option_name ? `, ${brandOrder.shipping_option_name}` : ""}).</p>
          <address className={o.address}>{formatAddress(order.ship_to)}</address>
          <p className={o.muted}>Buyer email: {order.email}</p>
        </div>
        {canManageOrderFulfillment(order) ? <BrandOrderControls brandOrder={brandOrder} returnTo={returnTo} /> : <p className={o.warn}>Fulfillment is disabled for this order here.</p>}
      </div>
    </article>
  );
}

export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; notice?: string; error?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "orders.view")) redirect("/admin/forbidden?needs=orders.view");
  const params = await searchParams;
  const view = pickView(params.view);
  const q = (params.q ?? "").slice(0, 80);
  const work = await countWork().catch(() => null);
  const returnTo = `/admin/orders?view=${view}`;
  const [groups, rows] = view === "queue" ? [await loadQueue(), []] : [[], await listOrders(view, q)];

  return (
    <div>
      <PageHeader title="Orders" subtitle="Buy each order from the brand, add the tracking, and the buyer is emailed." />
      {params.notice ? <Banner tone="success">{params.notice}</Banner> : null}
      {params.error ? <Banner tone="danger">{params.error}</Banner> : null}
      {!work && <Banner tone="warn">Queue and request counts are unavailable. <a href={returnTo}>Retry</a></Banner>}
      <Tabs
        label="Order views"
        active={`/admin/orders?view=${view}`}
        tabs={ORDER_VIEWS.map((v) => ({ href: `/admin/orders?view=${v.id}`, label: v.label, badge: v.id === "queue" ? work?.toBuy || undefined : v.id === "requests" ? work?.requests || undefined : undefined }))}
      />

      {view === "test" ? <Banner tone="warn">Test and unverified orders are records only, not real purchases. Do not buy or ship these orders.</Banner> : null}
      {view !== "queue" ? (
        <form className={o.search} action="/admin/orders">
          <input type="hidden" name="view" value={view} />
          <input name="q" defaultValue={q} placeholder="Order number or email" aria-label="Search orders" />
          <button className={styles.buttonSecondary} type="submit">Search</button>
        </form>
      ) : null}

      {view === "queue" ? (
        groups.length === 0 ? (
          <EmptyState title="Nothing to buy right now">New verified live paid orders show up here, grouped by brand.</EmptyState>
        ) : (
          groups.map((group) => (
            <section className={o.group} key={group.slug}>
              <div className={o.groupHead}>
                <h2>{group.name}</h2>
                <span className={o.muted}>{group.toBuy.length} to buy{group.waiting.length ? `, ${group.waiting.length} waiting for tracking` : ""}</span>
                {group.storeUrl ? <a href={group.storeUrl} target="_blank" rel="noopener noreferrer">Open store</a> : null}
              </div>
              <div className={o.cards}>
                {group.toBuy.map((entry) => <QueueCard key={entry.brandOrder.id} entry={entry} returnTo={returnTo} />)}
                {group.waiting.map((entry) => <QueueCard key={entry.brandOrder.id} entry={entry} returnTo={returnTo} />)}
              </div>
            </section>
          ))
        )
      ) : rows.length === 0 ? (
        <EmptyState title="No orders here">{view === "requests" ? "No open cancel or return requests." : q ? "Nothing matches that search." : "Orders will appear here."}</EmptyState>
      ) : (
        <table className={styles.table}>
          <thead><tr><th>Order</th><th>When</th><th>Buyer</th><th>Status</th><th className={o.num}>Total</th></tr></thead>
          <tbody>
            {rows.map((row) => {
              const progress = describeOrder(row, []);
              return (
                <tr key={row.id}>
                  <th scope="row"><Link href={`/admin/orders/${row.id}`}>{row.order_number}</Link> {!isLiveOrder(row) ? <Badge tone="warn">{row.is_test === true && row.stripe_livemode === false ? "Test" : "Unverified payment mode"}</Badge> : null}</th>
                  <td>{when(row.paid_at ?? row.placed_at)}</td>
                  <td>{row.email}{row.ship_to?.country && row.ship_to.country !== "US" ? ` · ${row.ship_to.country}` : ""}</td>
                  <td>{row.status !== "paid" ? <Badge>{row.status === "pending" ? "Not paid" : "Never paid"}</Badge> : <Badge tone={progress.tone === "bad" ? "danger" : progress.tone === "warn" ? "warn" : progress.tone === "good" ? "success" : undefined}>{isLiveOrder(row) ? adminLabel(row.fulfillment_status) : `Recorded: ${row.fulfillment_status.replace(/_/g, " ")}`}</Badge>}</td>
                  <td className={o.num}>{formatCents(row.total_cents)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
