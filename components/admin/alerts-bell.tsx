import Link from "next/link";
import { Icon } from "@/components/admin/icons";
import { getAdminAlertSummary } from "@/lib/admin-alerts";
import { bellDisplay } from "@/lib/alert-bell";

/** Top-bar bell with the live alert count. Streams in via Suspense so it never delays a page. */
export async function AlertsBell() {
  const { label, badge } = bellDisplay(await getAdminAlertSummary());
  return (
    <Link href="/admin/analytics/alerts" className="adm-icon-btn" aria-label={label} title={label}>
      <Icon name="bell" />
      {badge ? <span className="adm-dot" aria-hidden="true">{badge}</span> : null}
    </Link>
  );
}

export function AlertsBellPlaceholder() {
  return (
    <Link href="/admin/analytics/alerts" className="adm-icon-btn" aria-label="Alerts">
      <Icon name="bell" />
    </Link>
  );
}
