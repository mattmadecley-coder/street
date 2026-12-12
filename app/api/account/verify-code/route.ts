import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { CUSTOMER_COOKIE, sessionCookieOptions, verifyLoginCode } from "@/lib/customer-auth";
import { cleanEmail } from "@/lib/orders";

export const dynamic = "force-dynamic";

const MESSAGES = {
  wrong: "That code is not right. Check it and try again.",
  expired: "That code has expired. Ask for a new one.",
  locked: "Too many wrong tries. Ask for a new code.",
} as const;

export async function POST(request: Request) {
  if (rateLimited(`verify:${clientIp(request)}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  let body: { email?: unknown; code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const email = cleanEmail(body.email);
  if (!email || typeof body.code !== "string") return NextResponse.json({ error: "Enter your email and the code." }, { status: 400 });
  const result = await verifyLoginCode(email, body.code);
  if (!result.ok) return NextResponse.json({ error: MESSAGES[result.reason] }, { status: 400 });
  const response = NextResponse.json({ ok: true, email: result.customer.email });
  response.cookies.set(CUSTOMER_COOKIE, result.token, sessionCookieOptions(result.expiresAt));
  return response;
}
