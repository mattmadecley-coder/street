import { redirect } from "next/navigation";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, PageHeader, Tabs } from "@/components/admin/ui";
import { SubmitButton } from "@/components/admin/submit-button";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { cleanKey } from "@/lib/stripe-api";
import { saveStoreSettingsAction } from "./actions";
import { STORE_TABS } from "./tabs";
import o from "@/app/admin/orders/orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Store" };

function Setup({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
      <Badge tone={ok ? "success" : "warn"}>{ok ? "Ready" : "To do"}</Badge>
      <strong>{label}</strong>
      <span className={o.muted}>{detail}</span>
    </li>
  );
}

export default async function AdminStorePage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "commerce.write")) redirect("/admin/forbidden?needs=commerce.write");
  const { notice, error } = await searchParams;
  const settings = await getCommerceSettings({ fresh: true });

  const stripeKey = cleanKey(process.env.STRIPE_SECRET_KEY);
  const stripeMode = stripeKey.startsWith("sk_live") || stripeKey.startsWith("rk_live") ? "live" : stripeKey ? "test" : "missing";
  const hasWebhook = Boolean(process.env.STRIPE_WEBHOOK_SECRET);
  const hasEmail = Boolean(process.env.RESEND_API_KEY);
  const hasAddress = Boolean(process.env.BRAND_REPORTS_MAILING_ADDRESS);

  return (
    <div>
      <PageHeader title="Store" subtitle="How Street sells: checkout, prices, shipping and returns." />
      <Tabs label="Store sections" active="/admin/store" tabs={STORE_TABS} />
      {notice ? <Banner tone="success">{notice}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}

      <section className={styles.section}>
        <div className={styles.sectionHead}><h2>Before real orders</h2></div>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
          <Setup ok={stripeMode !== "missing"} label="Payments" detail={stripeMode === "test" ? "Stripe is in test mode: only test cards work. Switch to live keys when you go live." : stripeMode === "live" ? "Stripe is live: real cards are charged." : "Add the Stripe keys in Coolify."} />
          <Setup ok={hasWebhook} label="Stripe webhook" detail={hasWebhook ? "Stripe tells the store about payments, refunds and disputes." : "In Stripe, add a webhook to /api/webhooks/stripe, then put its signing secret in Coolify as STRIPE_WEBHOOK_SECRET."} />
          <Setup ok={hasEmail} label="Email sending" detail={hasEmail ? "Order emails and sign-in codes can be sent." : "Add RESEND_API_KEY in Coolify. Until then no emails are sent, including sign-in codes and shipping updates."} />
          <Setup ok={hasAddress} label="Mailing address" detail={hasAddress ? "Added to the bottom of marketing emails." : "Add BRAND_REPORTS_MAILING_ADDRESS in Coolify (a real postal address for email rules)."} />
        </ul>
      </section>

      <form action={saveStoreSettingsAction} className={styles.section}>
        <input type="hidden" name="return" value="/admin/store" />
        <div className={styles.sectionHead}><h2>Selling</h2></div>
        <div className={o.forms} style={{ maxWidth: 560 }}>
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input type="checkbox" name="checkoutEnabled" defaultChecked={settings.checkoutEnabled} style={{ width: "auto" }} />
            <span><strong>Checkout is open</strong><br /><span className={o.muted}>Turn off to stop new orders at once. Shoppers can still browse.</span></span>
          </label>
          <label>Markup on every brand price (%)
            <input name="markupPct" inputMode="decimal" defaultValue={String(settings.markupPct)} required />
            <span className={o.muted}>Brands and single items can have their own price. Changing this updates prices on the site within a minute or two.</span>
          </label>
          <div className={o.formRow}>
            <label>Return window (days)<input name="returnDays" inputMode="numeric" defaultValue={String(settings.returnDays)} required /></label>
            <label>Support email<input name="supportEmail" type="email" defaultValue={settings.supportEmail} placeholder="hello@streetdotcom.com" /></label>
          </div>
          <div className={o.formRow}>
            <label>Reference shipping estimate ($, never charged automatically)<input name="defaultShipping" inputMode="decimal" defaultValue={(settings.defaultShippingCents / 100).toFixed(2)} required /></label>
            <label>Name shown at checkout<input name="defaultShippingName" defaultValue={settings.defaultShippingName} maxLength={80} /></label>
          </div>
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input type="checkbox" name="testModeBanner" defaultChecked={settings.testModeBanner} style={{ width: "auto" }} />
            <span>Show a &ldquo;test payments only&rdquo; strip while Stripe is in test mode</span>
          </label>
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input type="checkbox" name="stripeTax" defaultChecked={settings.taxMode === "stripe"} style={{ width: "auto" }} />
            <span>Calculate tax with Stripe (test mode only)</span>
          </label>
          <div className={o.buttons}><SubmitButton pendingText="Saving…" className={styles.button}>Save settings</SubmitButton></div>
        </div>
      </form>
    </div>
  );
}
