import { redirect } from "next/navigation";
import { Banner, PageHeader, Tabs } from "@/components/admin/ui";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { renderOrderEmail, siteUrl } from "@/lib/order-emails";
import { ORDER_EMAIL_KINDS, sampleEmailContext } from "@/lib/order-email-samples";
import { STORE_TABS } from "../tabs";
import o from "@/app/admin/orders/orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Store emails" };

export default async function AdminStoreEmailsPage() {
  const principal = await requireUser();
  if (!can(principal.role, "commerce.write")) redirect("/admin/forbidden?needs=commerce.write");
  const settings = await getCommerceSettings();
  const base = { siteUrl: siteUrl(), supportEmail: settings.supportEmail, returnDays: settings.returnDays };
  const hasEmail = Boolean(process.env.RESEND_API_KEY);

  return (
    <div>
      <PageHeader title="Store" subtitle="The emails buyers get about their orders, shown with made-up order details." />
      <Tabs label="Store sections" active="/admin/store/emails" tabs={STORE_TABS} />
      {hasEmail ? null : <Banner tone="warn">No email service is connected yet, so these are not being sent. Orders still work and the order page shows when an email was not sent.</Banner>}
      <p className={o.muted}>Replies go to {settings.supportEmail || "the sender address"}. Change it and the return days under Store settings.</p>
      <div className={o.cards}>
        {ORDER_EMAIL_KINDS.map(({ kind, label, when }) => {
          const email = renderOrderEmail(kind, sampleEmailContext(kind, base));
          return (
            <article className={o.card} key={kind}>
              <div className={o.cardHead}><strong>{label}</strong><span className={o.muted}>{when}</span></div>
              <p className={o.muted}>Subject: <strong>{email.subject}</strong></p>
              <iframe title={`${label} preview`} srcDoc={email.html} sandbox="" loading="lazy" style={{ width: "100%", height: 560, border: "1px solid #ddd", borderRadius: 8, background: "#fff" }} />
            </article>
          );
        })}
      </div>
    </div>
  );
}
