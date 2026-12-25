import { isLiveOrder, canManageOrderFulfillment } from "@/lib/order-mode";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, PageHeader } from "@/components/admin/ui";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit-button";
import { SubmitButton } from "@/components/admin/submit-button";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { adminLabel, formatAddress, loadOrderDetail, orderMoney } from "@/lib/admin-orders-data";
import { formatCents } from "@/lib/money";
import { BrandOrderControls } from "../brand-order-controls";
import { cancelOrderAction, completeReturnAction, declineRequestAction, refundAction, saveNoteAction, sendDelayNoteAction } from "../actions";
import o from "../orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Order" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

function describeEvent(kind: string, detail: Record<string, unknown>): string {
  const brand = typeof detail.brand === "string" ? ` (${detail.brand})` : "";
  const cents = typeof detail.refundCents === "number" ? detail.refundCents : typeof detail.amountCents === "number" ? detail.amountCents : null;
  switch (kind) {
    case "created": return "Order started";
    case "paid": return "Payment received";
    case "brand_order_placed": return `Bought from the brand${brand}`;
    case "shipped": return `Shipped${brand}${detail.trackingNumber ? `, tracking ${detail.trackingNumber}` : ""}`;
    case "tracking_updated": return `Tracking changed${brand}`;
    case "delivered": return `Delivered${brand}`;
    case "flagged": return `Flagged${brand}: ${detail.note ?? ""}`;
    case "flag_cleared": return `Flag cleared${brand}`;
    case "refunded": return `Refunded ${cents === null ? "" : formatCents(cents)}${detail.reason ? `: ${detail.reason}` : ""}`;
    case "cancelled": return `Cancelled${cents ? `, ${formatCents(cents)} refunded` : ""}${detail.reason ? `: ${detail.reason}` : ""}`;
    case "brand_cancelled": return `Cancelled one brand${brand}${cents ? `, ${formatCents(cents)} refunded` : ""}${detail.reason ? `: ${detail.reason}` : ""}`;
    case "cancelled_by_buyer": return `Cancelled by the buyer, ${formatCents(cents ?? 0)} refunded`;
    case "cancel_requested": return `Buyer asked to cancel${detail.reason ? `: ${detail.reason}` : ""}`;
    case "return_requested": return `Buyer asked to return${detail.reason ? `: ${detail.reason}` : ""}`;
    case "request_declined": return `Request declined (${detail.kind ?? ""})`;
    case "return_completed": return `Return closed, ${formatCents(cents ?? 0)} refunded`;
    case "email_not_sent": return `Email not sent (${detail.kind ?? ""}): ${detail.reason ?? ""}`;
    case "note_saved": return "Internal note saved";
    case "delay_note_sent": return `Delay note ${detail.emailed === false ? "saved (email not sent)" : "emailed to the buyer"}${detail.message ? `: ${detail.message}` : ""}`;
    default: return kind.replace(/_/g, " ");
  }
}

export default async function AdminOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "orders.view")) redirect("/admin/forbidden?needs=orders.view");
  const { id } = await params;
  const { notice, error } = await searchParams;
  const detail = await loadOrderDetail(id);
  if (!detail) notFound();
  const { order, items, brandOrders, brandNames, refunds, requests, events } = detail;
  const money = orderMoney(detail);
  const liveOrder = isLiveOrder(order);
  const operational = canManageOrderFulfillment(order);
  const canEditNote = can(principal.role, "orders.manage");
  const canManage = canEditNote && operational;
  const canRefund = can(principal.role, "orders.refund") && operational;
  const returnTo = `/admin/orders/${order.id}`;
  const paid = order.status === "paid";
  const remaining = (order.total_cents ?? 0) - money.refundedCents;
  const anyShipped = brandOrders.some((b) => b.status === "shipped" || b.status === "delivered");
  const open = requests.filter((r) => r.status === "requested");

  return (
    <div>
      <PageHeader
        title={`Order ${order.order_number}`}
        crumbs={[{ label: "Orders", href: "/admin/orders" }, { label: order.order_number }]}
        subtitle={<>{order.email} · {paid ? `Paid ${when(order.paid_at)}` : `Started ${when(order.placed_at)}, not paid`}</>}
        actions={<>{!liveOrder ? <Badge tone="warn">{order.is_test === true && order.stripe_livemode === false ? "Test order" : "Unverified payment mode"}</Badge> : null}<Badge tone={order.fulfillment_status === "cancelled" ? "danger" : order.fulfillment_status === "needs_attention" || order.fulfillment_status === "return_requested" ? "warn" : "info"}>{paid ? (liveOrder ? adminLabel(order.fulfillment_status) : `Recorded: ${order.fulfillment_status.replace(/_/g, " ")}`) : "Not paid"}</Badge></>}
      />
      {!liveOrder && <Banner tone="warn">{operational ? "Staging simulation only. Do not place a real brand purchase or ship anything." : "This is not a verified live order. Do not purchase, ship, refund, or contact the buyer. Fulfillment actions are disabled."}</Banner>}
      {liveOrder && !operational && <Banner tone="warn">Live orders cannot be fulfilled from staging.</Banner>}
      {notice ? <Banner tone="success">{notice}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {open.length && operational ? <Banner tone="warn">This order has {open.length} open request{open.length > 1 ? "s" : ""}. See Requests below.</Banner> : null}

      <div className={o.cols}>
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>Items</h2></div>
          <table className={o.items}>
            <thead><tr><th>Item</th><th className={o.num}>Qty</th><th className={o.num}>Street price</th><th className={o.num}>Brand price</th><th className={o.num}>Markup</th></tr></thead>
            <tbody>
              {items.map((item) => {
                const street = item.street_price_cents ?? Math.round(Number(item.unit_price) * 100);
                return (
                  <tr key={item.id}>
                    <td>
                      {item.product_slug ? <Link href={`/products/${item.product_slug}`} target="_blank">{item.title}</Link> : item.title}
                      <div className={o.muted}>{[item.variant_label, brandNames[item.brand_slug ?? ""] ?? item.brand_slug].filter(Boolean).join(" · ")}</div>
                      {item.customer_note ? <div className={o.note}>Buyer&rsquo;s note: {item.customer_note}</div> : null}
                    </td>
                    <td className={o.num}>{item.quantity}</td>
                    <td className={o.num}>{formatCents(street)}</td>
                    <td className={o.num}>{formatCents(item.brand_price_cents)}</td>
                    <td className={o.num}>{formatCents((street - (item.brand_price_cents ?? 0)) * item.quantity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {order.customer_note ? <div className={o.note}><strong>Buyer&rsquo;s order note:</strong> {order.customer_note}</div> : null}
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>Money</h2></div>
          <dl className={o.kv}>
            <dt>Items</dt><dd>{formatCents(order.subtotal_cents)}</dd>
            <dt>Shipping</dt><dd>{formatCents(order.shipping_cents)}</dd>
            {order.tax_cents ? <><dt>Tax</dt><dd>{formatCents(order.tax_cents)}</dd></> : null}
            {order.processing_fee_cents ? <><dt>Processing fee (estimated)</dt><dd>{formatCents(order.processing_fee_cents)}</dd></> : null}
            <dt><strong>{liveOrder ? "Buyer paid" : "Recorded total (not verified live revenue)"}</strong></dt><dd><strong>{formatCents(order.total_cents)}</strong></dd>
            <dt>Brands cost{money.actualCostKnown ? "" : " (expected)"}</dt><dd>{formatCents(money.costCents)}</dd>
            <dt>Stripe fee</dt><dd>{order.stripe_fee_cents === null || order.stripe_fee_cents === undefined ? "not known yet" : formatCents(order.stripe_fee_cents)}</dd>
            <dt>Refunded</dt><dd>{formatCents(money.refundedCents)}</dd>
            <dt><strong>{liveOrder ? "Profit" : "Recorded estimate (not live profit)"}</strong></dt><dd><strong>{formatCents(money.profitCents)}</strong></dd>
          </dl>
          <p className={o.muted}>Profit = buyer paid, less tax, refunds, what the brands cost and the Stripe fee. {money.actualCostKnown ? "Uses what you entered as paid." : "Brand cost is the expected price until you enter what you paid."}</p>
        </section>
      </div>

      <section className={styles.section}>
        <div className={styles.sectionHead}><h2>Ship to</h2></div>
        <address className={o.address}
          data-street-delivery={canManage && paid && order.is_test === true && order.stripe_livemode === false && order.ship_to && !["cancelled", "returned", "delivered"].includes(order.fulfillment_status)
            ? JSON.stringify({
                number: order.order_number, address: order.ship_to,
                lines: items.filter(item => item.source_url && brandOrders.some(b => b.brand_slug === item.brand_slug && b.status === "queued"))
                  .map(item => ({ brand: item.brand_slug, url: item.source_url, title: item.title, variant: item.variant_label, quantity: item.quantity })),
              }) : undefined}
        >{formatAddress(order.ship_to) || "No address."}</address>
        {order.stripe_payment_intent_id ? <p className={o.muted}>Stripe payment {order.stripe_payment_intent_id}{order.stripe_livemode ? "" : " (test mode)"}</p> : null}
        <p className={o.muted}>Came from: {detail.source ?? "Direct or unknown"}</p>
      </section>

      {brandOrders.length ? (
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>{liveOrder ? "Buying from the brands" : operational ? "Simulate fulfillment" : "Recorded brand orders"}</h2></div>
          <div className={o.cards}>
            {brandOrders.map((brandOrder) => (
              <article className={o.card} key={brandOrder.id}>
                <div className={o.cardHead}>
                  <strong>{brandNames[brandOrder.brand_slug] ?? brandOrder.brand_slug}</strong>
                  <Badge tone={brandOrder.status === "needs_attention" ? "danger" : brandOrder.status === "cancelled" ? undefined : "info"}>{brandOrder.status.replace(/_/g, " ")}</Badge>
                  <span className={o.muted}>Brand shipping {formatCents(brandOrder.brand_shipping_cents)}{brandOrder.shipping_option_name ? ` (${brandOrder.shipping_option_name})` : ""}</span>
                </div>
                <dl className={o.kv}>
                  {brandOrder.brand_order_number ? <><dt>Brand order number</dt><dd>{brandOrder.brand_order_number}</dd></> : null}
                  {brandOrder.actual_cost_cents !== null ? <><dt>You paid</dt><dd>{formatCents(brandOrder.actual_cost_cents)}</dd></> : null}
                  {brandOrder.placed_at ? <><dt>Bought</dt><dd>{when(brandOrder.placed_at)}{brandOrder.placed_by ? ` by ${brandOrder.placed_by}` : ""}</dd></> : null}
                  {brandOrder.tracking_number ? <><dt>Tracking</dt><dd>{brandOrder.tracking_url ? <a href={brandOrder.tracking_url} target="_blank" rel="noopener noreferrer">{brandOrder.tracking_number}</a> : brandOrder.tracking_number}{brandOrder.tracking_carrier ? ` (${brandOrder.tracking_carrier})` : ""}</dd></> : null}
                </dl>
                {canManage && paid && order.fulfillment_status !== "cancelled" ? <BrandOrderControls brandOrder={brandOrder} returnTo={returnTo} canRefund={canRefund} /> : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {requests.length ? (
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>Requests from the buyer</h2></div>
          <div className={o.cards}>
            {requests.map((request) => (
              <article className={o.card} key={request.id}>
                <div className={o.cardHead}>
                  <strong>{request.kind === "cancel" ? "Cancel" : "Return"}</strong>
                  <Badge tone={request.status === "requested" ? "warn" : request.status === "declined" ? "danger" : "success"}>{request.status}</Badge>
                  <span className={o.muted}>{when(request.created_at)}</span>
                </div>
                {request.reason ? <p>&ldquo;{request.reason}&rdquo;</p> : <p className={o.muted}>No reason given.</p>}
                {request.resolved_at ? <p className={o.muted}>Closed {when(request.resolved_at)}{request.resolved_by ? ` by ${request.resolved_by}` : ""}{request.resolution_note ? `: ${request.resolution_note}` : ""}</p> : null}
                {request.status === "requested" && canRefund ? (
                  <div className={o.forms}>
                    {request.kind === "return" ? (
                      <form action={completeReturnAction} className={o.forms}>
                        <input type="hidden" name="requestId" value={request.id} />
                        <input type="hidden" name="return" value={returnTo} />
                        <div className={o.formRow}>
                          <label>Refund now (item price)<input name="amount" inputMode="decimal" placeholder={(Math.max(0, Math.min(remaining, money.itemsCents)) / 100).toFixed(2)} required /></label>
                          <label>Note (optional)<input name="note" maxLength={300} /></label>
                        </div>
                        <ConfirmSubmitButton confirmText="The returned parcel arrived and looks unused. This refunds the buyer on Stripe and cannot be undone." confirmTitle="Refund this return?" confirmLabel="Refund" pendingText="Refunding…" className={styles.button}>Parcel arrived: refund</ConfirmSubmitButton>
                      </form>
                    ) : (
                      <p className={o.muted}>To cancel: ask the brand to cancel, then use Cancel and refund below.</p>
                    )}
                    <form action={declineRequestAction} className={o.forms}>
                      <input type="hidden" name="requestId" value={request.id} />
                      <input type="hidden" name="return" value={returnTo} />
                      <label>Why declined (shown only to you; email the buyer yourself)<input name="note" maxLength={300} /></label>
                      <SubmitButton pendingText="Saving…" className={styles.buttonSecondary}>Decline request</SubmitButton>
                    </form>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {paid && (canRefund || refunds.length > 0) ? (
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>{canRefund ? "Cancel or refund" : "Recorded refunds"}</h2></div>
          {canRefund ? <><p className={o.muted}>Left to refund: {formatCents(Math.max(0, remaining))}.</p>
          <div className={o.cols}>
            {order.fulfillment_status !== "cancelled" && !anyShipped && remaining > 0 ? (
              <form action={cancelOrderAction} className={o.forms}>
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="return" value={returnTo} />
                <label>Reason (emailed to the buyer)<input name="reason" maxLength={300} placeholder="Sold out at the brand" /></label>
                <ConfirmSubmitButton confirmText={`This cancels the order, stops the brand orders and refunds ${formatCents(Math.max(0, remaining))} to the buyer. If you already bought it from the brand, ask the brand to cancel too. It cannot be undone.`} confirmTitle="Cancel and refund?" confirmLabel="Cancel and refund" danger pendingText="Cancelling…" className={styles.buttonDanger}>Cancel and refund everything</ConfirmSubmitButton>
              </form>
            ) : (
              <p className={o.muted}>{anyShipped ? "Part of this order shipped, so it cannot be cancelled. Use a return or a refund of an amount." : "Nothing left to cancel."}</p>
            )}
            {remaining > 0 ? (
              <form action={refundAction} className={o.forms}>
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="return" value={returnTo} />
                <div className={o.formRow}>
                  <label>Refund amount<input name="amount" inputMode="decimal" placeholder="25.00" required /></label>
                  <label>Reason (emailed to the buyer)<input name="reason" maxLength={300} required /></label>
                </div>
                <ConfirmSubmitButton confirmText="This sends the money back to the buyer's card on Stripe and cannot be undone." confirmTitle="Refund this amount?" confirmLabel="Refund" pendingText="Refunding…" className={styles.buttonSecondary}>Refund an amount</ConfirmSubmitButton>
              </form>
            ) : null}
          </div>
          </> : null}
          {refunds.length ? (
            <table className={styles.table}>
              <thead><tr><th>Refund</th><th>When</th><th>Reason</th><th>By</th></tr></thead>
              <tbody>{refunds.map((r) => <tr key={r.stripe_refund_id ?? `${r.refunded_at}-${r.amount}`}><td>{formatCents(Math.round(Number(r.amount) * 100))}</td><td>{when(r.refunded_at)}</td><td>{r.reason ?? ""}</td><td>{r.created_by ?? ""}</td></tr>)}</tbody>
            </table>
          ) : null}
        </section>
      ) : null}

      {canManage && paid && !["cancelled", "returned", "delivered"].includes(order.fulfillment_status) ? (
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>Tell the buyer about a delay</h2></div>
          <form action={sendDelayNoteAction} className={o.forms}>
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="return" value={returnTo} />
            <label>What to tell them (emailed to {order.email})<textarea name="message" rows={2} maxLength={500} required placeholder="The brand is restocking. We expect to ship in about two weeks." /></label>
            <ConfirmSubmitButton confirmText={`This emails ${order.email} that the order is taking longer. It also reminds them they can cancel before it ships.`} confirmTitle="Email the buyer?" confirmLabel="Send email" pendingText="Sending..." className={styles.buttonSecondary}>Send delay email</ConfirmSubmitButton>
          </form>
        </section>
      ) : null}

      {canEditNote ? (
        <section className={styles.section}>
          <div className={styles.sectionHead}><h2>Internal note</h2></div>
          <form action={saveNoteAction} className={o.forms}>
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="return" value={returnTo} />
            <textarea name="note" rows={3} maxLength={2000} defaultValue={order.internal_note ?? ""} placeholder="Only you and your team see this." />
            <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.buttonSecondary}>Save note</SubmitButton></div>
          </form>
        </section>
      ) : null}

      <section className={styles.section}>
        <div className={styles.sectionHead}><h2>History</h2></div>
        <ul className={o.timeline}>
          {events.map((event) => <li key={event.id}><span className={o.muted}>{when(event.at)}</span><span>{describeEvent(event.kind, event.detail ?? {})} <span className={o.muted}>· {event.actor}</span></span></li>)}
        </ul>
      </section>
    </div>
  );
}
