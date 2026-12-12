import { createHmac, timingSafeEqual } from "node:crypto";

/** Minimal Stripe REST client (no SDK dependency). Test vs live is decided by which key is configured. */
export function stripeSecretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return key && /^sk_(test|live)_/.test(key) ? key : null;
}

export const isStripeLiveKey = (key: string) => key.startsWith("sk_live_");

export async function stripePost<T>(path: string, params: Record<string, string>, idempotencyKey: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  const key = stripeSecretKey();
  if (!key) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY missing or malformed).");
  const response = await fetchImpl(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": idempotencyKey },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  if (!response.ok) throw new Error(json?.error?.message ?? `Stripe request failed (${response.status})`);
  return json as T;
}

/** Verifies a Stripe-Signature header (t=...,v1=...) against the raw request body. Rejects stale timestamps. */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowSec: number = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => part.trim().split("=") as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === "t")?.[1]);
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(timestamp) || !signatures.length || Math.abs(nowSec - timestamp) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  return signatures.some((signature) => {
    const candidate = Buffer.from(signature, "hex");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}
