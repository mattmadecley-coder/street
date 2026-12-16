import { createHmac, timingSafeEqual } from "node:crypto";
import { isStagingSite } from "@/lib/site-env";

/**
 * Minimal Stripe REST client (no SDK dependency). Test or live is decided by which keys are configured.
 * The staging site refuses a live key outright, so a copy-paste mistake can never take real money there.
 */
export type StripeMode = "test" | "live";

/** Keys pasted into a settings page often pick up quotes, commas, semicolons or spaces at the ends. Stripe rejects those, so drop them. */
export function cleanKey(value: string | undefined): string {
  return (value ?? "").trim().replace(/^[^A-Za-z0-9_]+/, "").replace(/[^A-Za-z0-9_]+$/, "");
}

export function stripeSecretKey(): string | null {
  const key = cleanKey(isStagingSite() ? (process.env.STRIPE_TEST_SECRET_KEY || process.env.STRIPE_SECRET_KEY) : process.env.STRIPE_SECRET_KEY);
  if (!key || !/^sk_(test|live)_/.test(key)) return null;
  if (isStagingSite() && key.startsWith("sk_live_")) return null;
  return key;
}

export function stripePublishableKey(): string | null {
  const key = cleanKey(isStagingSite() ? (process.env.STRIPE_TEST_PUBLISHABLE_KEY || process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) : (process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY));
  if (!key || !/^pk_(test|live)_/.test(key)) return null;
  if (isStagingSite() && key.startsWith("pk_live_")) return null;
  return key;
}

export const isStripeLiveKey = (key: string) => key.startsWith("sk_live_");

/** "test", "live", or null when Stripe is not set up. The secret and publishable keys must agree. */
export function stripeMode(): StripeMode | null {
  const secret = stripeSecretKey();
  const publishable = stripePublishableKey();
  if (!secret || !publishable) return null;
  const secretLive = isStripeLiveKey(secret);
  if (secretLive !== publishable.startsWith("pk_live_")) return null;
  return secretLive ? "live" : "test";
}

export function stripeWebhookSecret(): string | null {
  const secret = cleanKey(isStagingSite() ? (process.env.STRIPE_TEST_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET) : process.env.STRIPE_WEBHOOK_SECRET);
  return secret && secret.startsWith("whsec_") ? secret : null;
}

type StripeError = { error?: { message?: string; code?: string; type?: string } };

export class StripeRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "StripeRequestError";
    this.status = status;
    this.code = code;
  }
}

async function stripeRequest<T>(method: "GET" | "POST", path: string, params: Record<string, string> | null, idempotencyKey: string | null, fetchImpl: typeof fetch): Promise<T> {
  const key = stripeSecretKey();
  if (!key) throw new StripeRequestError("Stripe is not configured (a test or live secret key is missing).", 503);
  const query = method === "GET" && params && Object.keys(params).length ? `?${new URLSearchParams(params).toString()}` : "";
  const response = await fetchImpl(`https://api.stripe.com/v1/${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: method === "POST" ? new URLSearchParams(params ?? {}).toString() : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await response.json().catch(() => null)) as (StripeError & Record<string, unknown>) | null;
  if (!response.ok) throw new StripeRequestError(json?.error?.message ?? `Stripe request failed (${response.status})`, response.status, json?.error?.code);
  return json as T;
}

export const stripePost = <T>(path: string, params: Record<string, string>, idempotencyKey: string, fetchImpl: typeof fetch = fetch) =>
  stripeRequest<T>("POST", path, params, idempotencyKey, fetchImpl);

export const stripeGet = <T>(path: string, params: Record<string, string> = {}, fetchImpl: typeof fetch = fetch) =>
  stripeRequest<T>("GET", path, params, null, fetchImpl);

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

export type StripePaymentIntent = {
  id: string;
  object: "payment_intent";
  status: "requires_payment_method" | "requires_confirmation" | "requires_action" | "processing" | "requires_capture" | "canceled" | "succeeded";
  amount: number;
  amount_received?: number;
  currency: string;
  client_secret?: string | null;
  livemode: boolean;
  metadata?: Record<string, string>;
  latest_charge?: string | { id: string; balance_transaction?: string | { fee?: number } | null; receipt_url?: string | null } | null;
  last_payment_error?: { message?: string } | null;
};

export type StripeRefund = { id: string; amount: number; status: string; payment_intent?: string | null; reason?: string | null; created: number };
