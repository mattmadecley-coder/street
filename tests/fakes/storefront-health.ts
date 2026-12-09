// Test stand-in for lib/storefront-health.ts (see tests/alias-hooks.mjs).
export type StorefrontHealth = { status: "open" | "closed" | "unknown"; reason?: string };
export async function inspectStorefront(): Promise<StorefrontHealth> {
  return { status: "open" };
}
