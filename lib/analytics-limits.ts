/**
 * Size limits for the public /api/analytics endpoint (audit A12).
 *
 * Measured on the live table (3 days): the 99th percentile of `metadata` is
 * 219 characters and the largest is 2,504, and a normal event body is well
 * under 3 KB. These limits sit far above real traffic and only stop abuse.
 */
export const MAX_ANALYTICS_BODY_CHARS = 16_384;
export const MAX_METADATA_CHARS = 4_096;

/** Returns the metadata to store: unchanged when small, a small marker when it is oversized. */
export function limitMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  let size = 0;
  try {
    size = JSON.stringify(value).length;
  } catch {
    return { truncated: true };
  }
  if (size > MAX_METADATA_CHARS) return { truncated: true, originalChars: size };
  return value as Record<string, unknown>;
}
