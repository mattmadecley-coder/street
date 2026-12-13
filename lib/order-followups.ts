import { supabaseRest } from "@/lib/supabase-rest";
import { getOrderById, getOrderItems, type OrderRow } from "@/lib/orders";
import { sendOrderEmail, siteUrl } from "@/lib/order-emails";
import { getCommerceSettings } from "@/lib/commerce-settings";

/**
 * Two optional emails, both off until switched on with an environment setting:
 *   CHECKOUT_REMINDER_EMAILS=on   one reminder for a checkout that was started and not paid
 *   ORDER_CHECKIN_EMAILS=on       one "how is your order" email after an order has shipped
 * Each order gets each email at most once (the order's timeline remembers it). People who unsubscribed
 * from Street emails, bounced or complained are skipped, and test orders never get them.
 */
export const REMINDER_AFTER_HOURS = 1;
export const REMINDER_UNTIL_HOURS = 20; // The unpaid-order cleanup gives up on an order at 24 hours.
export const CHECK_IN_AFTER_DAYS = 10;
export const CHECK_IN_UNTIL_DAYS = 40; // Turning this on never emails orders from long ago.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const followupEnabled = (name: "CHECKOUT_REMINDER_EMAILS" | "ORDER_CHECKIN_EMAILS", env: Record<string, string | undefined> = process.env) => (env[name] ?? "").trim().toLowerCase() === "on";

/** Pure: is this unpaid checkout in the window where one reminder is right? */
export function reminderDue(order: Pick<OrderRow, "status" | "placed_at" | "email" | "is_test">, now: number): boolean {
  if (order.status !== "pending" || order.is_test || !order.email) return false;
  const placed = Date.parse(order.placed_at);
  if (!Number.isFinite(placed)) return false;
  const age = now - placed;
  return age >= REMINDER_AFTER_HOURS * HOUR && age <= REMINDER_UNTIL_HOURS * HOUR;
}

/** Pure: is a shipped order in the window where the check-in email is right? */
export function checkInDue(order: Pick<OrderRow, "status" | "email" | "is_test">, shippedAt: string | null | undefined, now: number): boolean {
  if (order.status !== "paid" || order.is_test || !order.email || !shippedAt) return false;
  const shipped = Date.parse(shippedAt);
  if (!Number.isFinite(shipped)) return false;
  const age = now - shipped;
  return age >= CHECK_IN_AFTER_DAYS * DAY && age <= CHECK_IN_UNTIL_DAYS * DAY;
}

export type FollowupResult = { reminders: { checked: number; sent: number; skipped: number }; checkIns: { checked: number; sent: number; skipped: number } };

export async function runOrderFollowups({ now = Date.now(), limit = 25 }: { now?: number; limit?: number } = {}): Promise<FollowupResult> {
  const result: FollowupResult = { reminders: { checked: 0, sent: 0, skipped: 0 }, checkIns: { checked: 0, sent: 0, skipped: 0 } };
  const wantReminders = followupEnabled("CHECKOUT_REMINDER_EMAILS");
  const wantCheckIns = followupEnabled("ORDER_CHECKIN_EMAILS");
  if (!wantReminders && !wantCheckIns) return result;
  const address = process.env.BRAND_REPORTS_MAILING_ADDRESS?.trim();
  if (!address || !process.env.RESEND_API_KEY?.trim() || !siteUrl().startsWith("https://")) return result;
  const settings = await getCommerceSettings({ cached: true });
  const started = Date.now();
  for (const kind of ["checkout_reminder", "check_in"] as const) {
    const reminder = kind === "checkout_reminder";
    if (!(reminder ? wantReminders : wantCheckIns)) continue;
    const stats = reminder ? result.reminders : result.checkIns;
    const path = "due_order_followups?mail_kind=eq." + kind;
    const batch = await supabaseRest<{ id: string }[]>(path + "&select=id&order=placed_at.asc,id.asc&limit=" + limit, { noStore: true });
    for (const { id } of batch) {
      if (Date.now() - started > 20000) return result;
      stats.checked++;
      stats.skipped++;
      const [order, items] = await Promise.all([getOrderById(id), getOrderItems(id)]);
      if (!order || !order.stripe_livemode || !items.length) continue;
      // Recheck consent, payment, parcels and previous deliveries immediately before sending.
      const [row] = await supabaseRest<{ email: string; token: string; last_shipped: string | null }[]>(
        path + "&id=eq." + id + "&select=email,token,last_shipped", { noStore: true });
      if (!row?.token || row.email !== order.email) continue;
      if (!(reminder ? reminderDue(order, now) : checkInDue(order, row.last_shipped, now))) continue;
      // sendOrderEmail records the actual outcome and uses a stable per-order Resend key.
      const sent = await sendOrderEmail(kind, {
        order, items, siteUrl: siteUrl(), supportEmail: settings.supportEmail, returnDays: settings.returnDays,
        unsubscribeUrl: siteUrl() + "/api/email/unsubscribe?t=" + encodeURIComponent(row.token),
        mailingAddress: address,
      });
      if (sent.sent) {
        stats.sent++;
        stats.skipped--;
      }
    }
  }
  return result;
}
