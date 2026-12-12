import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { requestLoginCode } from "@/lib/customer-auth";
import { cleanEmail, getOrderByNumber, tokenMatches } from "@/lib/orders";

export const dynamic = "force-dynamic";

/** Emails a 6-digit sign-in code. After checkout the page sends the order link too, so the email is prefilled and checked. */
export async function POST(request: Request) {
  if (rateLimited(`code:${clientIp(request)}`, 8, 10 * 60_000)) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  let body: { email?: unknown; order?: unknown; token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  let email = cleanEmail(body.email);
  if (typeof body.order === "string" && typeof body.token === "string") {
    const order = await getOrderByNumber(body.order);
    if (order && tokenMatches(order, body.token)) email = order.email;
  }
  if (!email) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const result = await requestLoginCode(email);
  if (!result.ok) {
    return NextResponse.json({ error: result.reason === "rate_limited" ? "Too many codes for this email. Try again in an hour." : "Enter a valid email address." }, { status: 429 });
  }
  // The same answer whether or not an account exists, so this cannot be used to find out who has one.
  return NextResponse.json({ ok: true, email, ...(result.devCode ? { devCode: result.devCode } : {}) });
}
