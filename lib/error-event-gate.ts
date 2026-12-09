/**
 * Browser-side limiter for error-type tracking events (audit A12).
 *
 * One browser once looped the same unhandled rejection 48,214 times in 50
 * minutes. This gate lets each distinct error through once per page load and
 * caps how many distinct errors of each type one page load can report. Types
 * it does not know about are always allowed, so normal shopping events are
 * never affected.
 */
export const ERROR_EVENT_CAPS: Record<string, number> = {
  javascript_error: 5,
  unhandled_rejection: 5,
  broken_image: 10,
};

export function createErrorEventGate(caps: Record<string, number> = ERROR_EVENT_CAPS) {
  const seen = new Set<string>();
  const sent = new Map<string, number>();
  return function allow(eventType: string, key: string): boolean {
    const cap = caps[eventType];
    if (cap === undefined) return true;
    const id = `${eventType}\u0000${key}`;
    if (seen.has(id)) return false;
    const count = sent.get(eventType) ?? 0;
    if (count >= cap) return false;
    seen.add(id);
    sent.set(eventType, count + 1);
    return true;
  };
}
