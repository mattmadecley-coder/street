import styles from "@/app/admin/admin.module.css";
import { AnalyticsNav } from "@/components/admin/analytics-nav";
import { Banner, PageHeader, StatTile } from "@/components/admin/ui";
import { requireUser } from "@/lib/admin-guard";
import { getAdminRange } from "@/lib/admin-range";
import { getAnalyticsRowsLight } from "@/lib/analytics";
import { estimateWeightedValue } from "@/lib/analytics-estimated-value";
import { buildWindowStats, inWindow } from "@/lib/analytics-metrics";
import { loadRangeRollup } from "@/lib/analytics-range";
import { cacheFriendlySinceMs, timeZoneLabel } from "@/lib/date-range";
import { appEnvironment } from "@/lib/environment";
import { loadCheckoutProgress, loadCheckoutStarts, loadShippingQuoteDiagnostics, type CheckoutProgress } from "@/lib/analytics-store-funnel";
import { loadOrderSources } from "@/lib/order-sources";
import { checkoutFunnel, currentMs, EMPTY_SALES, hasLiveOrders, loadSales, salesMode } from "@/lib/sales";

export const dynamic = "force-dynamic";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const pct = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);

async function loadRawFunnel(range: { startMs: number; endMs: number }) {
  const { events, clicks } = await getAnalyticsRowsLight(new Date(cacheFriendlySinceMs(range.startMs)).toISOString());
  const inEvents = inWindow(events, range.startMs, range.endMs);
  const inClicks = inWindow(clicks, range.startMs, range.endMs);
  return { stats: buildWindowStats(inEvents, inClicks), estimatedValue: estimateWeightedValue(inEvents, inClicks) };
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ range?: string; start?: string; end?: string; compare?: string; days?: string }> }) {
  await requireUser();
  const range = await getAdminRange(await searchParams);
  const now = currentMs();
  const environment = appEnvironment();
  const [live, sales, funnelRollup, starts, checkoutProgress, shippingDiagnostics, sources] = await Promise.all([
    hasLiveOrders(now),
    loadSales(range.timeZone, range.startDateInput, range.endDateInput),
    loadRangeRollup(range, now, true),
    loadCheckoutStarts(range.startMs, range.endMs),
    loadCheckoutProgress(range.startMs, range.endMs),
    loadShippingQuoteDiagnostics(range.startMs, range.endMs),
    loadOrderSources(range.startMs, range.endMs),
  ]);
  const mode = salesMode(live);
  const data = sales ?? EMPTY_SALES;
  // The roll-up answers when every completed day is stored. When it cannot (a gap before the daily job has run,
  // or a database with no daily job), read the raw events instead of showing 0 sessions, the way Home does.
  const raw = funnelRollup ? null : await loadRawFunnel(range);
  const stats = funnelRollup?.stats ?? raw?.stats;
  const funnel = checkoutFunnel({ sessions: stats?.sessions ?? 0, bagAdds: stats?.bagAdds ?? 0, checkoutClicks: starts?.sessions ?? 0 }, data.orders);
  const estimated = funnelRollup?.estimatedValue ?? raw?.estimatedValue ?? 0;
  const intent = stats?.intentValue ?? 0;
  const customers = data.newCustomers + data.returningCustomers;
  const noOrders = data.orders === 0;
  const progressStep = (type: keyof CheckoutProgress["steps"]) => checkoutProgress?.steps[type];
  const progressNote = (type: keyof CheckoutProgress["steps"], fallback: string) => {
    const step = progressStep(type);
    return step ? `${step.sessions.toLocaleString()} sessions · ${step.people.toLocaleString()} people` : fallback;
  };

  const salesTiles = (
    <div className="adm-tiles u-my-18">
      <StatTile emphasis={mode === "live" ? "primary" : undefined} label="Net sales" value={money.format(data.netSales)} note={noOrders ? "No orders in this range" : `Gross ${money.format(data.grossSales)} − discounts ${money.format(data.discounts)} − returns ${money.format(data.returns)}`} />
      <StatTile label="Gross sales" value={money.format(data.grossSales)} note="Line prices × quantity, before discounts and returns" />
      <StatTile label="Orders" value={data.orders.toLocaleString()} note={data.cancelledOrders ? `${data.cancelledOrders} cancelled (${money.format(data.cancelledValue)})` : "Paid orders, excluding cancelled"} />
      <StatTile label="Average order value" value={money.format(data.averageOrderValue)} note="(Gross sales − discounts) ÷ orders" />
      <StatTile label="Conversion rate" value={pct(funnel.conversionRate)} note={`${data.orders.toLocaleString()} orders ÷ ${funnel.sessions.toLocaleString()} sessions`} />
      <StatTile label="Returns" value={money.format(data.returns)} note={`${data.refundedOrders} order${data.refundedOrders === 1 ? "" : "s"} refunded in this range`} />
      <StatTile label="New customers" value={data.newCustomers.toLocaleString()} note={customers ? `${pct(data.newCustomers / customers)} of customers` : "No identified customers"} />
      <StatTile label="Returning customers" value={data.returningCustomers.toLocaleString()} note={customers ? `${pct(data.returningCustomers / customers)} of customers` : "Ordered before this range"} />
    </div>
  );
  const preSaleTiles = (
    <div className="adm-tiles u-my-18">
      <StatTile label="Checkouts started" value={starts ? funnel.checkoutsInitiated.toLocaleString() : "Unknown"} note={starts ? "Visits that opened the checkout page" : "The event log could not be read"} />
      <StatTile label="Cart adds" value={funnel.addToCartEvents.toLocaleString()} note="Add-to-cart events from likely-human visitors" />
    </div>
  );

  return (
    <div>
      <AnalyticsNav active="/admin/analytics/sales" />
      <PageHeader
        title="Sales"
        subtitle={<>Orders, sales and checkout results for {range.label.toLowerCase()} ({range.startDateInput === range.endDateInput ? range.startDateInput : `${range.startDateInput} to ${range.endDateInput}`}, {timeZoneLabel(range.timeZone)}). Test orders are never counted here.</>}
      />
      {environment !== "production" ? <Banner tone="warn">This is the {environment} site. Its numbers are separate from the live store and are not real sales.</Banner> : null}
      {live === null ? <Banner tone="warn">The orders tables could not be read, so this page is showing the pre-sale view. Sales figures below are missing, not zero.</Banner> : null}
      {mode === "presale" ? (
        <Banner tone="info">No paid orders yet. Cart adds and checkouts started are shown now. Sales, refunds and conversion fill in as soon as the first order is paid.</Banner>
      ) : null}

      {mode === "live" ? (
        <>
          <div className={styles.analyticsSummaryHead}><div><p className={styles.analyticsEyebrow}>Sales</p><h2>Performance at a glance</h2></div></div>
          {salesTiles}
          <div className={styles.analyticsSummaryHead}><div><p className={styles.analyticsEyebrow}>Shopping activity</p><h2>Carts and checkouts</h2></div></div>
          {preSaleTiles}
        </>
      ) : (
        <>
          <div className={styles.analyticsSummaryHead}><div><p className={styles.analyticsEyebrow}>Shopping activity</p><h2>Carts and checkouts</h2></div></div>
          {preSaleTiles}
          <div className={styles.analyticsSummaryHead}><div><p className={styles.analyticsEyebrow}>Sales</p><h2>Orders (none recorded yet)</h2></div></div>
          {salesTiles}
        </>
      )}

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Checkout funnel</h2></div>
        <div className="u-scroll-x">
          <table className={styles.table}>
            <thead><tr><th>Step</th><th>Count</th><th>Note</th></tr></thead>
            <tbody>
              <tr><td>Sessions</td><td>{funnel.sessions.toLocaleString()}</td><td>Likely-human sessions</td></tr>
              <tr><td>Added to cart</td><td>{funnel.addToCartEvents.toLocaleString()}</td><td>Add-to-cart events</td></tr>
              <tr><td>Started checkout</td><td>{starts ? funnel.checkoutsInitiated.toLocaleString() : "Unknown"}</td><td>Visits that opened the checkout page</td></tr>
              <tr><td>Form field progress</td><td>{progressStep("checkout_field_progress")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_field_progress", "The event log could not be read")}</td></tr>
              <tr><td>Address completed</td><td>{progressStep("checkout_address_completed")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_address_completed", "The event log could not be read")}</td></tr>
              <tr><td>Shipping quoted</td><td>{progressStep("checkout_shipping_quoted")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_shipping_quoted", "The event log could not be read")}</td></tr>
              <tr><td>Payment ready</td><td>{progressStep("checkout_payment_ready")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_payment_ready", "The event log could not be read")}</td></tr>
              <tr><td>Complete-order button clicks</td><td>{progressStep("checkout_complete_order_clicked")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_complete_order_clicked", "The event log could not be read")}</td></tr>
              <tr><td>Complete-order attempts</td><td>{progressStep("checkout_submit_clicked")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_submit_clicked", "The event log could not be read")}</td></tr>
              <tr><td>Payment attempts</td><td>{progressStep("checkout_payment_attempted")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_payment_attempted", "The event log could not be read")}</td></tr>
              <tr><td>Validation failures</td><td>{progressStep("checkout_validation_failed")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_validation_failed", "The event log could not be read")}</td></tr>
              <tr><td>Payment failures</td><td>{progressStep("checkout_payment_failed")?.events.toLocaleString() ?? "Unknown"}</td><td>{progressNote("checkout_payment_failed", "The event log could not be read")}</td></tr>
              <tr><td>Orders completed</td><td>{funnel.ordersCompleted.toLocaleString()}</td><td>{noOrders ? "None recorded" : "Recorded paid orders"}</td></tr>
              <tr><td>Conversion rate</td><td>{pct(funnel.conversionRate)}</td><td>Orders ÷ sessions</td></tr>
              <tr><td>Checkout completion</td><td>{pct(funnel.checkoutCompletionRate)}</td><td>{funnel.checkoutCompletionRate === null ? "Unknown until orders are recorded" : "Orders ÷ checkout visits (capped at 100%)"}</td></tr>
              <tr><td>Checkout abandonment</td><td>{pct(funnel.checkoutAbandonmentRate)}</td><td>{funnel.checkoutAbandonmentRate === null ? "Unknown until orders are recorded" : "1 − completion"}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Shipping quote diagnostics</h2></div>
        <p className={styles.rowMeta}>Addressed quote attempts measured in the browser, with its existing analytics consent settings. Requests with no recorded result (including abandoned or superseded requests) are not counted as failures. Counts are events within the selected period, not matched request/result pairs.</p>
        {shippingDiagnostics === null ? <p className={styles.rowMeta}>Diagnostics unavailable for this range. Try a shorter range; missing data is not zero.</p> : shippingDiagnostics.requests === 0 && shippingDiagnostics.results === 0 ? (
          <p className={styles.rowMeta}>No shipping quote diagnostics recorded in this range. Older visits may predate this tracking.</p>
        ) : (
          <div className="u-scroll-x"><table className={styles.table}>
            <thead><tr><th>Measure</th><th>Value</th></tr></thead>
            <tbody>
              <tr><td>Quote requests</td><td>{shippingDiagnostics.requests.toLocaleString()}</td></tr>
              <tr><td>Recorded results</td><td>{shippingDiagnostics.results.toLocaleString()}</td></tr>
              <tr><td>Brand rates returned</td><td>{shippingDiagnostics.outcomes.quoted.toLocaleString()}</td></tr>
              <tr><td>Fallback rates returned</td><td>{shippingDiagnostics.outcomes.fallback.toLocaleString()}</td></tr>
              <tr><td>Shipping unavailable</td><td>{shippingDiagnostics.outcomes.unavailable.toLocaleString()}</td></tr>
              <tr><td>Cart issues</td><td>{shippingDiagnostics.outcomes.cart_issue.toLocaleString()}</td></tr>
              <tr><td>Network errors</td><td>{shippingDiagnostics.outcomes.network_error.toLocaleString()}</td></tr>
              <tr><td>HTTP errors</td><td>{shippingDiagnostics.outcomes.http_error.toLocaleString()}</td></tr>
              <tr><td>Timed out</td><td>{shippingDiagnostics.outcomes.timeout.toLocaleString()}</td></tr>
              <tr><td>Average result time</td><td>{shippingDiagnostics.avgDurationMs === null ? "-" : `${(shippingDiagnostics.avgDurationMs / 1000).toFixed(2)} s`}</td></tr>
              <tr><td>95th percentile result time</td><td>{shippingDiagnostics.p95DurationMs === null ? "-" : `${(shippingDiagnostics.p95DurationMs / 1000).toFixed(2)} s`}</td></tr>
            </tbody>
          </table></div>
        )}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Where orders came from</h2></div>
        {sources === null ? <p className={styles.rowMeta}>The orders could not be read, so sources are missing, not zero.</p> : sources.length ? (
          <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Source</th><th>Orders</th><th>Sales</th></tr></thead><tbody>{sources.map((row) => <tr key={row.source}><td>{row.source}</td><td>{row.orders}</td><td>{money.format(row.salesCents / 100)}</td></tr>)}</tbody></table></div>
        ) : <p className={styles.rowMeta}>No paid orders in this range. Each order saves the campaign tags (utm_source, utm_medium) of the link the buyer came from, so ads and social posts should use them.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Product performance</h2></div>
        {data.topProducts.length ? (
          <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Product</th><th>Brand</th><th>Units</th><th>Orders</th><th>Net revenue</th></tr></thead><tbody>{data.topProducts.map((row) => <tr key={row.key}><td>{row.title}</td><td>{row.brand}</td><td>{row.units}</td><td>{row.orders}</td><td>{money.format(row.revenue)}</td></tr>)}</tbody></table></div>
        ) : <p className={styles.rowMeta}>No orders in this range. Top products by sales appear here once orders exist.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Brand performance</h2></div>
        {data.topBrands.length ? (
          <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Brand</th><th>Units</th><th>Orders</th><th>Net revenue</th></tr></thead><tbody>{data.topBrands.map((row) => <tr key={row.brand}><td>{row.brand}</td><td>{row.units}</td><td>{row.orders}</td><td>{money.format(row.revenue)}</td></tr>)}</tbody></table></div>
        ) : <p className={styles.rowMeta}>No orders in this range. Top brands by sales appear here once orders exist.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}><h2>Sales by day</h2></div>
        {data.trend.length ? (
          <div className="u-scroll-x"><table className={styles.table}><thead><tr><th>Day</th><th>Orders</th><th>Gross</th><th>Discounts</th><th>Returns</th><th>Net</th></tr></thead><tbody>{data.trend.map((row) => <tr key={row.day}><td>{row.day}</td><td>{row.orders}</td><td>{money.format(row.gross)}</td><td>{money.format(row.discounts)}</td><td>{money.format(row.returns)}</td><td>{money.format(row.net)}</td></tr>)}</tbody></table></div>
        ) : <p className={styles.rowMeta}>No sales in this range.</p>}
      </div>

      <p className={styles.rowMeta}>Definitions: gross sales = line prices × quantity before discounts and returns; net sales = gross − discounts − returns (returns count on the day they were refunded); average order value = (gross − discounts) ÷ orders; new customers have no earlier paid order, returning customers do. Estimated value and Intent value are pre-sale measures and are never added to sales.</p>
    </div>
  );
}
