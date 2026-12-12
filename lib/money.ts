/** Money for display. Amounts are whole cents everywhere; this is the only place they turn into "$12.50". */
export function formatCents(cents: number | null | undefined, options: { free?: string } = {}): string {
  const value = cents ?? 0;
  if (value === 0 && options.free) return options.free;
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return `${sign}$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "5-7 business days", "about 3 days", or null when the brand gave no estimate. */
export function transitText(min: number | null | undefined, max: number | null | undefined): string | null {
  if (!min && !max) return null;
  const lo = min ?? max ?? 0;
  const hi = max ?? min ?? 0;
  if (lo <= 0 && hi <= 0) return null;
  return lo === hi ? `${lo} business day${lo === 1 ? "" : "s"}` : `${lo}-${hi} business days`;
}
