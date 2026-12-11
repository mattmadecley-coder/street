// Wording for the analytics date-range loading state (see components/admin/date-range-picker.tsx).
// Real progress cannot be measured (the server renders the page in one go), so the UI shows an
// indeterminate bar and this message, which says the same range the person picked.
export const SLOW_RANGE_LOAD_MS = 8_000;
export const STUCK_RANGE_LOAD_MS = 45_000;

export function rangeLoadingMessage(label: string, elapsedMs: number): string {
  if (elapsedMs >= STUCK_RANGE_LOAD_MS) return `Still loading ${label}. This is taking much longer than usual: try a shorter range or reload the page.`;
  if (elapsedMs >= SLOW_RANGE_LOAD_MS) return `Loading ${label}. Larger ranges can take a few seconds.`;
  return `Loading ${label}...`;
}
