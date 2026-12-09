import { hasSupabaseCatalog, supabaseRestAll } from "@/lib/supabase-rest";

export type OverviewContact = { status: string; phone: string | null; source: string | null; device_type: string | null; emails_sent: number; open_count: number; click_count: number; created_at: string };
export type OverviewPopupEvent = { type: string; created_at: string };
export type OverviewBrandEmail = { status: string; open_count: number; first_clicked_at: string | null };

export const OVERVIEW_CONTACT_CAP = 50_000;
export const OVERVIEW_POPUP_CAP = 100_000;
export const OVERVIEW_BRAND_EMAIL_CAP = 50_000;

/**
 * Data for the Email overview page. Every read is paged (an unpaged read is cut at 1,000 rows by the database
 * API, so the old page quietly under-counted past 1,000 contacts), and a failed read or a hit cap is reported
 * instead of being shown as zero or as a complete number (audit D5 / P1-8).
 */
export async function loadEmailOverviewData(nowMs: number = Date.now()): Promise<{
  contacts: OverviewContact[];
  popup: OverviewPopupEvent[];
  brandEmails: OverviewBrandEmail[];
  failed: boolean;
  truncated: boolean;
}> {
  if (!hasSupabaseCatalog()) return { contacts: [], popup: [], brandEmails: [], failed: false, truncated: false };
  const since30 = new Date(nowMs - 30 * 86_400_000).toISOString();
  const opts = { revalidateSeconds: 60 };
  let failed = false;
  const safe = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await read();
    } catch (error) {
      failed = true;
      console.error("Email overview read failed", error);
      return [];
    }
  };
  const [contacts, popup, brandEmails] = await Promise.all([
    safe(() => supabaseRestAll<OverviewContact[]>("email_contacts?select=status,phone,source,device_type,emails_sent,open_count,click_count,created_at&order=created_at.desc,id.desc", 1000, OVERVIEW_CONTACT_CAP, opts)),
    safe(() => supabaseRestAll<OverviewPopupEvent[]>(`email_popup_events?select=type,created_at&created_at=gte.${encodeURIComponent(since30)}&order=created_at.desc,id.desc`, 1000, OVERVIEW_POPUP_CAP, opts)),
    safe(() => supabaseRestAll<OverviewBrandEmail[]>("brand_report_emails?select=status,open_count,first_clicked_at&status=eq.sent&order=created_at.desc,id.desc", 1000, OVERVIEW_BRAND_EMAIL_CAP, opts)),
  ]);
  const truncated = contacts.length >= OVERVIEW_CONTACT_CAP || popup.length >= OVERVIEW_POPUP_CAP || brandEmails.length >= OVERVIEW_BRAND_EMAIL_CAP;
  return { contacts, popup, brandEmails, failed, truncated };
}