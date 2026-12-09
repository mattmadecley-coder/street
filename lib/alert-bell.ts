/** What the top-bar bell shows for an alert summary. Kept pure so it can be tested without rendering. */
export type BellSummary = { count: number; critical: number; unavailable?: boolean };

export function bellDisplay(summary: BellSummary): { label: string; badge: string | null; unavailable: boolean } {
  // "Could not compute" must never look like "nothing needs attention".
  if (summary.unavailable) return { label: "Alerts: could not be checked right now", badge: "!", unavailable: true };
  const { count, critical } = summary;
  const label = count === 0 ? "Alerts: nothing needs attention" : `Alerts: ${count} need attention${critical ? `, ${critical} critical` : ""}`;
  return { label, badge: count > 0 ? String(count) : null, unavailable: false };
}
