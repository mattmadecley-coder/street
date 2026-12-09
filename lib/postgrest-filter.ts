// Values placed inside a PostgREST query string (`table?col=eq.${value}`). A raw value containing `&`, `#`,
// `%` or a space can add extra filters or cut the query short (`x&status=neq.sent`). New code should build
// filters with these; existing call sites are converted gradually, form-fed values first (audit item D3).

const COLUMN = /^[a-z_][a-z0-9_]*$/i;

/** One value for an `eq.`, `neq.`, `gt.`... filter, URL-encoded so it cannot add parameters. */
export function pgValue(value: string | number | boolean): string {
  return encodeURIComponent(String(value));
}

/** `col=eq.value` as one safe query-string part. */
export function eq(column: string, value: string | number | boolean): string {
  if (!COLUMN.test(column)) throw new Error("Invalid column name.");
  return `${column}=eq.${pgValue(value)}`;
}

/**
 * `col=in.("a","b")`: every value is quoted (PostgREST treats commas and parentheses inside quotes as data),
 * backslash and quote are escaped, and the text is URL-encoded, so a value cannot end the list or add filters.
 */
export function inList(column: string, values: Array<string | number>): string {
  if (!COLUMN.test(column)) throw new Error("Invalid column name.");
  const items = values.map((value) => `"${encodeURIComponent(String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"'))}"`);
  return `${column}=in.(${items.join(",")})`;
}
