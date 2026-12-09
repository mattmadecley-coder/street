// Small CSV helpers for the admin analytics export.

/**
 * One CSV cell, always quoted. A text value that starts with = + - @ (or a tab or carriage
 * return) is prefixed with an apostrophe so a spreadsheet shows it as text instead of running
 * it as a formula (CSV injection: visitors control search queries, paths and metadata).
 * Real numbers and booleans are written as they are, so negative numbers stay numbers.
 */
export function csvCell(value: unknown): string {
  let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

export function csv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\n");
}

/** Outbound clicks per product id. Clicks without a product id cannot be attributed and are skipped. */
export function countOutboundByProduct(clicks: Array<{ product_id: string | null }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const click of clicks) {
    if (!click.product_id) continue;
    counts.set(click.product_id, (counts.get(click.product_id) ?? 0) + 1);
  }
  return counts;
}
