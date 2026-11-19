import styles from "@/app/admin/admin.module.css";
import { EmailTabs } from "@/components/admin/email-tabs";
import { SubmitButton } from "@/components/admin/submit-button";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit-button";
import { supabaseRest } from "@/lib/supabase-rest";
import { BOUNCE_ERROR, easternYesterday, isBounced, lastMonthEnd, lastMonthEnd as lastWeekEnd, reportsConfig, weekStartFor, type ReportRow } from "@/lib/brand-report";
import { findContactsAction, generateRecapAction, generateReportsAction, saveContactAction, sendAllDraftsAction, sendReportAction, sendTestAction, skipReportAction } from "./actions";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";

export const dynamic = "force-dynamic";

type ReportWithBrand = ReportRow & { brands: { id: string; slug: string; name: string } | null };
type BrandContact = {
  id: string; slug: string; name: string; store_url: string;
  brand_contacts: {
    contact_email: string | null; contact_email_source: string | null; contact_email_checked_at: string | null; reports_opted_out_at: string | null;
    email_bounced_at: string | null; bounced_email: string | null; bounce_reason: string | null;
  } | null;
};

/** Spelled-out confirmation for the irreversible "send real email to a brand" actions. */
function sendAllConfirmText(rows: ReportWithBrand[], drafts: number) {
  const lines = rows
    .filter((row) => row.status === "draft")
    .slice(0, 12)
    .map((row) => `• ${row.brands?.name ?? "Unknown brand"} → ${row.to_email ?? "no email"}`);
  const more = drafts > 12 ? `\n…and ${drafts - 12} more` : "";
  return `Send ${drafts} real email${drafts === 1 ? "" : "s"} to brands?\n\n${lines.join("\n")}${more}\n\nThis cannot be undone.`;
}

function sendOneConfirmText(row: ReportWithBrand) {
  return `Send this email to ${row.brands?.name ?? "this brand"} (${row.to_email ?? "no email"})?\n\nThis cannot be undone.`;
}

const STATUS_LABEL: Record<ReportRow["status"], string> ={ draft: "Waiting for approval", sent: "Sent", skipped: "Skipped", failed: "Failed" };
// Click tracking (outbound_clicks) only has complete data from this day on.
const TRACKING_START = "2026-09-26";

export default async function AdminReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const principal = await requireUser();
  const canSend = can(principal.role, "reports.send");
  const canManage = can(principal.role, "reports.manage");
  const params = await searchParams;
  const config = reportsConfig();
  const [reports, brands] = await Promise.all([
    supabaseRest<ReportWithBrand[]>("brand_report_emails?select=*,brands(id,slug,name)&order=report_date.desc,kind.asc,created_at.desc&limit=80", { noStore: true }),
    supabaseRest<BrandContact[]>("brands?select=id,slug,name,store_url,brand_contacts(contact_email,contact_email_source,contact_email_checked_at,reports_opted_out_at,email_bounced_at,bounced_email,bounce_reason)&is_active=eq.true&order=name.asc", { noStore: true }),
  ]);

  // Group by kind + day: scheduled reports first, then historical rows.
  const KIND_ORDER = { monthly: 0, weekly: 1, recap: 2, daily: 3 } as const;
  const groups = new Map<string, { kind: ReportRow["kind"]; date: string; periodStart: string | null; rows: ReportWithBrand[] }>();
  for (const report of [...reports].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])) {
    const key = `${report.kind}|${report.report_date}|${report.period_start ?? ""}`;
    const group = groups.get(key) ?? { kind: report.kind, date: report.report_date, periodStart: report.period_start, rows: [] };
    group.rows.push(report);
    groups.set(key, group);
  }
  const bounced = brands.filter((brand) => brand.brand_contacts && isBounced(brand.brand_contacts));
  const unsubscribed = brands.filter((brand) => brand.brand_contacts?.reports_opted_out_at).length;
  const waiting = reports.filter((report) => report.status === "draft").length;
  const withEmail = brands.filter((brand) => brand.brand_contacts?.contact_email).length;
  const checked = brands.filter((brand) => brand.brand_contacts?.contact_email_checked_at).length;
  const blockers = [
    !config.apiKey && "RESEND_API_KEY isn't set — nothing can send yet.",
    !config.mailingAddress && "BRAND_REPORTS_MAILING_ADDRESS isn't set — required in every email by CAN-SPAM, so sending is blocked.",
  ].filter(Boolean) as string[];

  return (
    <div>
      <h1 className={styles.title}>Email</h1>
      <EmailTabs active="/admin/reports" />
      <h2 style={{ margin: "0 0 8px" }}>Brand outreach</h2>
      <p className={styles.subtitle}>
        On the first of each month (~9 AM ET), Street builds one monthly recap for every brand it sent shoppers to during the prior calendar month. Reports show the products visitors engaged with and a clearly labeled estimate of sales value, not claimed revenue. Brands whose address bounced are skipped until you fix the address.
        {config.autoSend ? " Auto-send is ON - monthly reports go out automatically." : " Auto-send is OFF - reports wait here for your approval."}
        {" "}From <strong>{config.from}</strong>, replies to <strong>{config.replyTo}</strong>. Test copies go to <strong>{config.testTo}</strong>.
      </p>

      {!canSend ? <p className={styles.notice}>{canManage ? "You can build and review reports, but only an admin or owner can send them to brands." : "You have view-only access to brand reports."}</p> : null}
      {blockers.map((message) => <p key={message} className={styles.noticeError}>{message}</p>)}
      {params.error ? <p className={styles.noticeError}>{params.error}</p> : null}
      {params.generated ? <p className={styles.notice}>Built {params.generated}.</p> : null}
      {params.finding ? <p className={styles.notice}>Looking up contact emails for {params.finding} brand(s) in the background — refresh in a minute or two.</p> : null}

      <div className={styles.cardGrid}>
        <div className={styles.statCard}><strong>{waiting}</strong><span>Waiting for approval</span></div>
        <div className={styles.statCard}><strong>{bounced.length}</strong><span>Bounced, on hold</span></div>
        <div className={styles.statCard}><strong>{withEmail} / {brands.length}</strong><span>Brands with an email</span></div>
        <div className={styles.statCard}><strong>{unsubscribed}</strong><span>Unsubscribed</span></div>
      </div>

      {bounced.length ? (
        <section className={styles.section} id="bounced">
          <div className={styles.sectionHead}>
            <div><h2>Bounced — no more emails until the address is updated</h2><p className={styles.rowMeta}>These addresses were rejected, so Street has stopped emailing them. Save a new address and the brand goes back to normal (its held reports become drafts again).</p></div>
          </div>
          <table className={styles.table}>
            <thead><tr><th>Brand</th><th>Bounced address</th><th>When</th><th>Why</th><th>New address</th></tr></thead>
            <tbody>
              {bounced.map((brand) => {
                const contact = brand.brand_contacts!;
                return (
                  <tr key={brand.id}>
                    <td><a href={brand.store_url} target="_blank" rel="noreferrer">{brand.name}</a></td>
                    <td>{contact.contact_email}</td>
                    <td className={styles.rowMeta}>{contact.email_bounced_at ? new Date(contact.email_bounced_at).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) : ""}</td>
                    <td className={styles.rowMeta}>{contact.bounce_reason ?? "Rejected by the brand's mail server"}</td>
                    <td>
                      <form action={saveContactAction} className={styles.inlineForm}>
                        <input type="hidden" name="brand_id" value={brand.id} />
                        <input name="email" type="email" placeholder="new address" className={styles.emailInput} required />
                        <SubmitButton pendingText="…" className={styles.buttonSecondary}>Save</SubmitButton>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      <section className={styles.section}>
        <div className={styles.sectionHead}><div><h2>Build reports</h2><p className={styles.rowMeta}>Monthly reports build themselves on the first of the month; use this to rebuild one or catch up. Re-building refreshes drafts with new numbers. Already-sent reports are never touched. Recaps are never sent automatically.</p></div></div>
        <div className="u-gap-32">
          <form action={generateReportsAction} className={`${styles.form} ${styles.formInline}`}>
            <div className={styles.field}><label htmlFor="monthly-date">Monthly report - month ending (Eastern)</label><input id="monthly-date" name="date" type="date" defaultValue={lastMonthEnd()} /></div>
            <SubmitButton pendingText="Building." className={styles.button}>Build monthly reports</SubmitButton>
          </form>
          <form action={generateReportsAction} className={`${styles.form} ${styles.formInline}`} hidden>
            <div className={styles.field}><label htmlFor="date">Weekly report — week ending Sunday (Eastern)</label><input id="date" name="date" type="date" defaultValue={lastWeekEnd()} /></div>
            <SubmitButton pendingText="Building…" className={styles.button}>Build weekly reports</SubmitButton>
          </form>
          <form action={generateRecapAction} className={`${styles.form} ${styles.formInline}`}>
            <div className={styles.field}><label htmlFor="from">Recap — from</label><input id="from" name="from" type="date" defaultValue={TRACKING_START} min={TRACKING_START} /></div>
            <div className={styles.field}><label htmlFor="to">to</label><input id="to" name="to" type="date" defaultValue={easternYesterday()} /></div>
            <SubmitButton pendingText="Building…" className={styles.button}>Build recaps</SubmitButton>
          </form>
        </div>
      </section>

      {[...groups.values()].map((group) => {
        const drafts = group.rows.filter((row) => row.status === "draft").length;
        const monthlyTitle = group.kind === "monthly" ? `Monthly report - ${group.periodStart ?? "start"} to ${group.date}` : null;
        const title = group.kind === "recap" ? `Recap · ${group.periodStart} → ${group.date}`
          : group.kind === "weekly" ? `Weekly · ${group.periodStart ?? weekStartFor(group.date)} → ${group.date}`
          : `Daily (old) · ${group.date}`;
        return (
          <section key={`${group.kind}-${group.date}-${group.periodStart}`} className={styles.section} aria-label={monthlyTitle ?? title}>
            <div className={styles.sectionHead}>
              <div><h2>{title}</h2><p className={styles.rowMeta}>{group.rows.length} brand(s) · {drafts} waiting</p></div>
              {drafts ? (
                <form action={sendAllDraftsAction}><input type="hidden" name="date" value={group.date} /><input type="hidden" name="kind" value={group.kind} />
                  <ConfirmSubmitButton
                    confirmText={sendAllConfirmText(group.rows, drafts)}
                    pendingText="Sending…"
                    className={styles.button}
                    disabled={blockers.length > 0 || !canSend}
                  >Approve &amp; send all {drafts}</ConfirmSubmitButton>
                </form>
              ) : null}
            </div>
            <div className={styles.rowList}>
              {group.rows.map((row) => (
                <details key={row.id} className={styles.row}>
                  <summary className={styles.rowSummary}>
                    <strong>{row.brands?.name ?? "Unknown brand"}</strong>
                    <span className={styles.pill}>{STATUS_LABEL[row.status]}</span>
                    {row.status === "skipped" && row.error === BOUNCE_ERROR ? <span className={styles.pillAlert}>Bounced</span> : null}
                    {row.status === "sent" ? (
                      row.complained_at ? <span className={styles.pillAlert}>Marked as spam</span>
                      : row.bounced_at ? <span className={styles.pillAlert}>Bounced</span>
                      : row.open_count ? <span className={styles.pill} title={`First opened ${row.first_opened_at ? new Date(row.first_opened_at).toLocaleString("en-US", { timeZone: "America/New_York" }) : ""} ET`}>Opened{row.open_count > 1 ? ` x${row.open_count}` : ""}</span>
                      : row.delivered_at ? <span className={styles.rowMeta}>Delivered, not opened</span>
                      : <span className={styles.rowMeta}>Sent</span>
                    ) : null}
                    <span className={styles.rowMeta}>
                      {row.stats.shoppers} shopper(s){row.stats.bagShoppers ? ` · ${row.stats.bagShoppers} bagged` : ""}{row.stats.checkoutShoppers ? ` · ${row.stats.checkoutShoppers} checkout` : ""} · {row.to_email ?? "no email"}{row.is_first ? " · first email" : ""}{row.error ? ` · ${row.error}` : ""}
                    </span>
                  </summary>
                  <div className={styles.rowBody}>
                    <p className={styles.rowMeta}>Subject: <strong>{row.subject}</strong></p>
                    <iframe title={`Email for ${row.brands?.name}`} srcDoc={row.html} className={styles.emailFrame} />
                    {row.status === "sent" ? (
                      <p className={styles.rowMeta}>Sent {row.sent_at ? new Date(row.sent_at).toLocaleString("en-US", { timeZone: "America/New_York" }) : ""} ET</p>
                    ) : (
                      <div className={`${styles.actions} u-mt-14`}>
                        <form action={sendReportAction}><input type="hidden" name="id" value={row.id} />
                          <ConfirmSubmitButton
                            confirmText={sendOneConfirmText(row)}
                            pendingText="Sending…"
                            className={styles.button}
                            disabled={blockers.length > 0 || !row.to_email || !canSend}
                          >Approve &amp; send</ConfirmSubmitButton>
                        </form>
                        <form action={sendTestAction}><input type="hidden" name="id" value={row.id} />
                          <SubmitButton pendingText="Sending test…" className={styles.buttonSecondary} disabled={!config.apiKey}>Send test to me</SubmitButton>
                        </form>
                        {row.status !== "skipped" ? (
                          <form action={skipReportAction}><input type="hidden" name="id" value={row.id} />
                            <SubmitButton pendingText="…" className={styles.buttonSecondary}>Skip</SubmitButton>
                          </form>
                        ) : null}
                      </div>
                    )}
                  </div>
                </details>
              ))}
            </div>
          </section>
        );
      })}

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <div><h2>Brand contact emails</h2><p className={styles.rowMeta}>{withEmail} of {brands.length} brands have an address · {checked} checked. Found automatically from each store&apos;s public contact/policy pages; anything you type here wins.</p></div>
          <div className="u-row">
            <form action={findContactsAction}><SubmitButton pendingText="Starting…" className={styles.button}>Find missing emails</SubmitButton></form>
            <form action={findContactsAction}><input type="hidden" name="all" value="1" /><SubmitButton pendingText="Starting…" className={styles.buttonSecondary}>Re-check all</SubmitButton></form>
          </div>
        </div>
        <table className={styles.table}>
          <thead><tr><th>Brand</th><th>Email</th><th>Found on</th><th>Reports</th></tr></thead>
          <tbody>
            {brands.map((brand) => {
              const contact = brand.brand_contacts;
              return (
                <tr key={brand.id}>
                  <td><a href={brand.store_url} target="_blank" rel="noreferrer">{brand.name}</a></td>
                  <td>
                    <form action={saveContactAction} className={styles.inlineForm}>
                      <input type="hidden" name="brand_id" value={brand.id} />
                      <input name="email" type="email" defaultValue={contact?.contact_email ?? ""} placeholder={contact?.contact_email_checked_at ? "none found" : "not checked yet"} className={styles.emailInput} />
                      <SubmitButton pendingText="…" className={styles.buttonSecondary}>Save</SubmitButton>
                    </form>
                  </td>
                  <td className={styles.rowMeta}>{contact?.contact_email_source === "manual" ? "set by you" : contact?.contact_email_source ? new URL(contact.contact_email_source).pathname : "—"}</td>
                  <td>
                    {contact?.reports_opted_out_at
                      ? <span className={styles.pillAlert} title="Opt-outs must be honored. Only re-enable in the database if the brand asks to resubscribe.">Unsubscribed</span>
                      : contact && isBounced(contact)
                        ? <span className={styles.pillAlert} title="This address bounced. Save a new one to resume.">Bounced</span>
                        : <span className={styles.rowMeta}>On</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
