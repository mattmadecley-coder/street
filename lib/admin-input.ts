// Validators for values that come straight from admin forms (A6). Each one is small and pure so the
// hostile cases (`../`, `&status=neq.x`, an SVG named .png, javascript: URLs) are unit tested.

/** Thrown for a value an admin typed or uploaded that we refuse; the message is meant to be shown. */
export class AdminInputError extends Error {}

export type ImageType = { mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; ext: "png" | "jpg" | "webp" | "gif" };

/** Identifies an image by its first bytes. The browser-supplied type and the file name are never trusted. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  const at = (index: number) => bytes[index];
  const ascii = (from: number, text: string) => [...text].every((char, i) => at(from + i) === char.charCodeAt(0));
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => at(i) === value)) return { mime: "image/png", ext: "png" };
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (bytes.length >= 6 && (ascii(0, "GIF87a") || ascii(0, "GIF89a"))) return { mime: "image/gif", ext: "gif" };
  if (bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  return null;
}

const segment = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/**
 * A storage folder built from form data (`brand-logos/${slug}`). Every part is reduced to lowercase
 * letters, digits and hyphens, so `../`, absolute paths, query strings and backslashes cannot escape it.
 */
export function safeStoragePrefix(prefix: string): string {
  const parts = prefix.split("/").map(segment).filter(Boolean);
  return parts.length ? parts.join("/") : "uploads";
}

/** A file name stem that is safe inside a storage path (the extension comes from the detected type). */
export function safeFileStem(name: string): string {
  const stem = name.replace(/\.[^./\\]*$/, "");
  return segment(stem.split(/[\\/]/).pop() ?? "") || "upload";
}

/**
 * Accepts an empty value, or an absolute https URL. With `allowSiteRelative`, a path on this site
 * ("/hero.mp4") is also accepted, for fields that may point at a bundled file.
 * Anything else (http:, javascript:, data:, protocol-relative //host, a bare word) is refused.
 */
export function cleanHttpsUrl(value: string, label: string, options: { allowSiteRelative?: boolean } = {}): string {
  const text = value.trim();
  if (!text) return "";
  if (options.allowSiteRelative && /^\/(?!\/)/.test(text) && !/[\\\s]/.test(text)) return text;
  let url: URL;
  try { url = new URL(text); } catch { throw new AdminInputError(`${label} must be a full https:// address.`); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw new AdminInputError(`${label} must be a full https:// address.`);
  return text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A database id from a form. Refuses anything that could add extra filters to a query string. */
export function cleanUuid(value: string, label = "id"): string {
  const text = value.trim();
  if (!UUID.test(text)) throw new AdminInputError(`That ${label} is not valid.`);
  return text.toLowerCase();
}

/** A real calendar date written YYYY-MM-DD (so 2026-02-31 and `2026-12-01&status=neq.x` are refused). */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** `base`, or `base-2`, `base-3`... the first one not already taken. */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}
