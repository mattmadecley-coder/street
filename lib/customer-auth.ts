import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { supabaseRest } from "@/lib/supabase-rest";
import { ensureCustomer, linkOrdersToCustomer, type Customer } from "@/lib/orders";
import { renderCodeEmail, sendEmail } from "@/lib/customer-emails";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { isStagingSite } from "@/lib/site-env";

/**
 * Shopper accounts without passwords. A shopper types their email, gets a 6-digit code, types it, and is
 * signed in for 30 days. Codes are stored hashed, expire in 10 minutes, allow 5 wrong tries and are limited
 * per email. Guests have no account; their orders are still found by the same email once they sign in.
 */
export const CUSTOMER_COOKIE = "street_customer";
const CODE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 30 * 24 * 3600_000;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const pepper = () => process.env.CUSTOMER_CODE_PEPPER || process.env.SUPABASE_SERVICE_ROLE_KEY || "street";
export const hashCode = (email: string, code: string) => sha256(`${pepper()}:${email.trim().toLowerCase()}:${code}`);
export const hashToken = (token: string) => sha256(`${pepper()}:session:${token}`);

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type RequestCodeResult = { ok: true; /** Only on staging with no email key, so the flow can be tried end to end. */ devCode?: string } | { ok: false; reason: "rate_limited" | "bad_email" };

export async function requestLoginCode(emailRaw: string, nowMs = Date.now()): Promise<RequestCodeResult> {
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z0-9-]{2,}$/i.test(email) || email.length > 254) return { ok: false, reason: "bad_email" };
  const since = new Date(nowMs - 3600_000).toISOString();
  const recent = await supabaseRest<Array<{ id: string }>>(`customer_login_codes?email=eq.${encodeURIComponent(email)}&created_at=gte.${encodeURIComponent(since)}&select=id`, { noStore: true });
  if (recent.length >= MAX_CODES_PER_HOUR) return { ok: false, reason: "rate_limited" };
  const code = newCode();
  await supabaseRest("customer_login_codes", {
    method: "POST",
    body: { email, code_hash: hashCode(email, code), expires_at: new Date(nowMs + CODE_TTL_MS).toISOString() },
    prefer: "return=minimal",
    noStore: true,
  });
  const settings = await getCommerceSettings();
  const rendered = renderCodeEmail(code, settings.supportEmail);
  const sent = await sendEmail({ to: email, subject: rendered.subject, html: rendered.html, text: rendered.text, replyTo: settings.supportEmail || undefined, tags: [{ name: "type", value: "login_code" }] });
  if (!sent.sent && sent.reason === "not_configured" && isStagingSite()) return { ok: true, devCode: code };
  return { ok: true };
}

export type VerifyResult = { ok: true; customer: Customer; token: string; expiresAt: Date } | { ok: false; reason: "wrong" | "expired" | "locked" };

export async function verifyLoginCode(emailRaw: string, codeRaw: string, nowMs = Date.now()): Promise<VerifyResult> {
  const email = emailRaw.trim().toLowerCase();
  const code = codeRaw.replace(/\D/g, "");
  const rows = await supabaseRest<Array<{ id: string; code_hash: string; expires_at: string; attempts: number; used_at: string | null }>>(
    `customer_login_codes?email=eq.${encodeURIComponent(email)}&used_at=is.null&select=id,code_hash,expires_at,attempts,used_at&order=created_at.desc&limit=1`,
    { noStore: true },
  );
  const row = rows[0];
  if (!row || Date.parse(row.expires_at) < nowMs) return { ok: false, reason: "expired" };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "locked" };
  if (code.length !== 6 || !safeEqual(row.code_hash, hashCode(email, code))) {
    await supabaseRest(`customer_login_codes?id=eq.${row.id}`, { method: "PATCH", body: { attempts: row.attempts + 1 }, prefer: "return=minimal", noStore: true });
    return { ok: false, reason: row.attempts + 1 >= MAX_ATTEMPTS ? "locked" : "wrong" };
  }
  await supabaseRest(`customer_login_codes?id=eq.${row.id}`, { method: "PATCH", body: { used_at: new Date(nowMs).toISOString() }, prefer: "return=minimal", noStore: true });
  const customer = await ensureCustomer(email);
  await supabaseRest(`customers?id=eq.${customer.id}`, { method: "PATCH", body: { last_sign_in_at: new Date(nowMs).toISOString() }, prefer: "return=minimal", noStore: true });
  await linkOrdersToCustomer(customer.id, email);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(nowMs + SESSION_TTL_MS);
  await supabaseRest("customer_sessions", { method: "POST", body: { token_hash: hashToken(token), customer_id: customer.id, expires_at: expiresAt.toISOString() }, prefer: "return=minimal", noStore: true });
  return { ok: true, customer, token, expiresAt };
}

export function sessionCookieOptions(expiresAt: Date) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", expires: expiresAt };
}
