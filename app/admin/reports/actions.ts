"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseRest } from "@/lib/supabase-rest";
import { runMonthlyBrandReports, runBrandRecaps, sendBrandReport, sendTestBrandReport, easternYesterday, lastMonthEnd, monthStartFor, BOUNCE_ERROR } from "@/lib/brand-report";
import { refreshBrandContact } from "@/lib/brand-contact-finder";
import { actorOf, requirePermission } from "@/lib/admin-guard";
import { recordAudit } from "@/lib/audit";

const back = (params: Record<string, string>) => redirect(`/admin/reports?${new URLSearchParams(params).toString()}`);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export async function sendReportAction(formData: FormData) {
  const actor = await requirePermission("reports.send");
  const result = await sendBrandReport(String(formData.get("id") ?? ""));
  await recordAudit(actorOf(actor), { action: "report.send", summary: `Sent a brand report email`, targetType: "report", targetId: String(formData.get("id") ?? ""), details: { ok: result.ok, error: result.error } });
  revalidatePath("/admin/reports");
  back(result.ok ? { sent: "1" } : { error: result.error ?? "Send failed" });
}

export async function sendTestAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const result = await sendTestBrandReport(String(formData.get("id") ?? ""));
  back(result.ok ? { tested: "1" } : { error: result.error ?? "Test send failed" });
}

/** Sends every draft in one group (same end date + kind). */
export async function sendAllDraftsAction(formData: FormData) {
  const actor = await requirePermission("reports.send");
  const date = String(formData.get("date") ?? "");
  const rawKind = String(formData.get("kind") ?? "");
  const kind = rawKind === "recap" || rawKind === "daily" || rawKind === "weekly" ? rawKind : "monthly";
  const drafts = await supabaseRest<Array<{ id: string }>>(`brand_report_emails?status=eq.draft&report_date=eq.${date}&kind=eq.${kind}&select=id`, { noStore: true });
  const errors: string[] = [];
  let sent = 0;
  for (const draft of drafts) {
    const result = await sendBrandReport(draft.id);
    if (result.ok) sent += 1; else errors.push(result.error ?? "failed");
  }
  await recordAudit(actorOf(actor), { action: "report.send_all", summary: `Sent ${sent} brand report email${sent === 1 ? "" : "s"}`, targetType: "report", details: { date, kind, sent, failed: errors.length } });
  revalidatePath("/admin/reports");
  back(errors.length ? { error: `Sent ${sent}; ${errors.length} failed: ${errors[0]}` } : { sent: String(sent) });
}

export async function skipReportAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const id = String(formData.get("id") ?? "");
  await supabaseRest(`brand_report_emails?id=eq.${id}&status=neq.sent`, { method: "PATCH", body: { status: "skipped", error: "Skipped by admin" }, prefer: "return=minimal" });
  await recordAudit(actorOf(actor), { action: "report.skip", summary: `Skipped a brand report`, targetType: "report", targetId: id });
  revalidatePath("/admin/reports");
  back({ skipped: "1" });
}

/** Builds monthly reports for the calendar month ending on the selected date (default: last month). */
export async function generateReportsAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const date = String(formData.get("date") ?? "") || lastMonthEnd();
  if (!isDate(date)) back({ error: "Pick a valid date" });
  const result = await runMonthlyBrandReports(date);
  await recordAudit(actorOf(actor), { action: "report.generate", summary: `Built monthly brand reports for the month ending ${date}`, targetType: "report", details: { date, drafts: result.drafts, sent: result.sent, problems: result.errors.length } });
  revalidatePath("/admin/reports");
  back(result.errors.length
    ? { error: `${result.errors.length} problem(s): ${result.errors[0]}` }
    : { generated: `month of ${monthStartFor(date)} to ${date}: ${result.drafts} draft(s), ${result.sent} sent, ${result.skipped} skipped (no email, unsubscribed or bounced)` });
}

export async function generateRecapAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const from = String(formData.get("from") ?? "");
  const to = String(formData.get("to") ?? "") || easternYesterday();
  if (!isDate(from) || !isDate(to) || from > to) back({ error: "Pick a valid date range" });
  const result = await runBrandRecaps(from, to);
  await recordAudit(actorOf(actor), { action: "report.recap", summary: `Built brand recaps for ${from} to ${to}`, targetType: "report", details: { from, to, drafts: result.drafts, problems: result.errors.length } });
  revalidatePath("/admin/reports");
  back(result.errors.length
    ? { error: `${result.errors.length} problem(s): ${result.errors[0]}` }
    : { generated: `recap ${from} to ${to}: ${result.drafts} draft(s), ${result.skipped} skipped (no email / unsubscribed)` });
}

/** Set a brand's contact email by hand (wins over the automatic finder from then on). Blank clears it. */
export async function saveContactAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const brandId = String(formData.get("brand_id") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back({ error: `"${email}" doesn't look like an email address` });
  const now = new Date().toISOString();
  // A bounce belongs to one address: typing the same address again keeps it blocked, a new one clears it.
  const before = (await supabaseRest<Array<{ contact_email: string | null; bounced_email: string | null }>>(`brand_contacts?brand_id=eq.${brandId}&select=contact_email,bounced_email`, { noStore: true }))[0];
  const stillBounced = Boolean(email) && before?.bounced_email?.toLowerCase() === email;
  await supabaseRest("brand_contacts?on_conflict=brand_id", {
    method: "POST",
    body: {
      brand_id: brandId, contact_email: email || null, contact_email_source: email ? "manual" : null, contact_email_checked_at: now, updated_at: now,
      ...(stillBounced ? {} : { email_bounced_at: null, bounced_email: null, bounce_reason: null }),
    },
    prefer: "resolution=merge-duplicates,return=minimal",
  });
  if (email && !stillBounced) {
    for (const reason of ["No contact email on file", BOUNCE_ERROR]) {
      await supabaseRest(`brand_report_emails?brand_id=eq.${brandId}&status=eq.skipped&error=eq.${encodeURIComponent(reason)}`, {
        method: "PATCH", body: { status: "draft", error: null, to_email: email }, prefer: "return=minimal",
      });
    }
  }
  await recordAudit(actorOf(actor), { action: "report.contact_save", summary: `Updated a brand contact`, targetType: "brand", targetId: brandId, details: { hasEmail: Boolean(email) } });
  revalidatePath("/admin/reports");
  back({ contact: "1" });
}

/** Runs the contact finder for every brand that hasn't been checked yet (or all, with ?all). Runs in the background. */
export async function findContactsAction(formData: FormData) {
  const actor = await requirePermission("reports.manage");
  const all = formData.get("all") === "1";
  const brands = await supabaseRest<Array<{ id: string; store_url: string; brand_contacts: { contact_email_checked_at: string | null; contact_email_source: string | null } | null }>>(
    "brands?select=id,store_url,brand_contacts(contact_email_checked_at,contact_email_source)&is_active=eq.true",
    { noStore: true },
  );
  const todo = brands.filter((brand) => brand.brand_contacts?.contact_email_source !== "manual" && (all || !brand.brand_contacts?.contact_email_checked_at));
  after(async () => {
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map((brand) => refreshBrandContact({ id: brand.id, storeUrl: brand.store_url }).catch((error) => console.error("contact finder", brand.store_url, error))));
    }
  });
  await recordAudit(actorOf(actor), { action: "report.find_contacts", summary: `Started looking up brand contact emails`, targetType: "report", details: { brands: todo.length, all } });
  back({ finding: String(todo.length) });
}
