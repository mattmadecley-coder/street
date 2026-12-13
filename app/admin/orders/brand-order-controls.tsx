import styles from "@/app/admin/admin.module.css";
import { SubmitButton } from "@/components/admin/submit-button";
import type { BrandOrderRow } from "@/lib/orders";
import { cancelBrandOrderAction, clearFlagAction, flagAction, markDeliveredAction, markPlacedAction, saveTrackingAction } from "./actions";
import o from "./orders.module.css";

/** The buttons for one brand order, matching where it is in its journey. */
export function BrandOrderControls({ brandOrder, returnTo, canRefund = false }: { brandOrder: BrandOrderRow; returnTo: string; canRefund?: boolean }) {
  const hidden = (
    <>
      <input type="hidden" name="brandOrderId" value={brandOrder.id} />
      <input type="hidden" name="return" value={returnTo} />
    </>
  );
  const { status } = brandOrder;
  const refundCents = (brandOrder.brand_subtotal_cents ?? 0) + (brandOrder.brand_shipping_cents ?? 0);
  // Sold out, or the brand cannot ship it: cancel just this part and refund it. The rest of the order carries on.
  const cannotFill = canRefund && (status === "queued" || status === "needs_attention" || status === "placed") ? (
    <details>
      <summary>Cannot get this item</summary>
      <form action={cancelBrandOrderAction} className={o.forms}>
        {hidden}
        <label>Why? The buyer sees this<textarea name="reason" rows={2} maxLength={300} required defaultValue="Sold out at the brand" /></label>
        <p className={o.muted}>Cancels this brand&rsquo;s part and refunds ${(refundCents / 100).toFixed(2)} (items and delivery). Other brands in the order are not affected. The buyer gets an email.</p>
        <div className={o.buttons}><SubmitButton pendingText="Cancelling…" className={styles.buttonSecondary}>Cancel this part and refund</SubmitButton></div>
      </form>
    </details>
  ) : null;

  if (status === "queued" || status === "needs_attention") {
    return (
      <div className={o.forms}>
        {status === "needs_attention" ? (
          <div className={o.note}>
            <strong>Needs attention:</strong> {brandOrder.note ?? "No note."}
            <form action={clearFlagAction}>{hidden}<SubmitButton pendingText="Clearing…" className={styles.buttonSecondary}>Clear flag</SubmitButton></form>
          </div>
        ) : null}
        <form action={markPlacedAction} className={o.forms}>
          {hidden}
          <div className={o.formRow}>
            <label>Brand&rsquo;s order number (optional)<input name="brandOrderNumber" maxLength={80} autoComplete="off" /></label>
            <label>What you paid, with shipping (optional)<input name="paid" inputMode="decimal" placeholder="54.00" autoComplete="off" /></label>
          </div>
          <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.button}>Mark as bought</SubmitButton></div>
        </form>
        {status === "queued" ? (
          <details>
            <summary>Something is wrong with this one</summary>
            <form action={flagAction} className={o.forms}>
              {hidden}
              <label>What is wrong?<textarea name="note" rows={2} maxLength={500} required placeholder="Sold out, price went up, brand needs the address checked…" /></label>
              <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.buttonSecondary}>Flag it</SubmitButton></div>
            </form>
          </details>
        ) : null}
        {cannotFill}
      </div>
    );
  }

  if (status === "placed" || status === "shipped") {
    return (
      <div className={o.forms}>
        {status === "shipped" ? <p className={o.muted}>Shipped. {brandOrder.tracking_number ? `Tracking ${brandOrder.tracking_number}.` : ""}</p> : null}
        <details open={status === "placed"}>
          <summary>{status === "placed" ? "Add tracking" : "Change tracking"}</summary>
          <form action={saveTrackingAction} className={o.forms}>
            {hidden}
            <div className={o.formRow}>
              <label>Carrier<input name="carrier" maxLength={60} defaultValue={brandOrder.tracking_carrier ?? ""} placeholder="UPS, USPS, DHL…" /></label>
              <label>Tracking number<input name="trackingNumber" maxLength={120} defaultValue={brandOrder.tracking_number ?? ""} autoComplete="off" /></label>
            </div>
            <label>Tracking link (optional)<input name="trackingUrl" type="url" maxLength={500} defaultValue={brandOrder.tracking_url ?? ""} placeholder="https://" /></label>
            <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.button}>{status === "placed" ? "Save and email the buyer" : "Save"}</SubmitButton></div>
          </form>
        </details>
        {status === "shipped" ? (
          <form action={markDeliveredAction}>{hidden}<SubmitButton pendingText="Saving…" className={styles.buttonSecondary}>Mark delivered</SubmitButton></form>
        ) : (
          <details>
            <summary>Something is wrong with this one</summary>
            <form action={flagAction} className={o.forms}>
              {hidden}
              <label>What is wrong?<textarea name="note" rows={2} maxLength={500} required /></label>
              <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.buttonSecondary}>Flag it</SubmitButton></div>
            </form>
          </details>
        )}
        {cannotFill}
      </div>
    );
  }

  return <p className={o.muted}>{status === "delivered" ? "Delivered." : status === "cancelled" ? "Cancelled." : "Waiting for payment."}</p>;
}
