import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { getOrderByNumber, tokenMatches } from "@/lib/orders";
import { currentCustomer } from "@/lib/customer-session";
import { submitOrderRequest, type RequestKind } from "@/lib/order-requests";

export const dynamic = "force-dynamic";

/** A shopper asks to cancel or return an order. They prove it is theirs with the order link or by being signed in. */
export async function POST(request: Request) {
  if (rateLimited(`orderreq:${clientIp(request)}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  let body: { order?: unknown; token?: unknown; kind?: unknown; reason?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const kind = body.kind === "cancel" || body.kind === "return" ? (body.kind as RequestKind) : null;
  const order = typeof body.order === "string" ? await getOrderByNumber(body.order) : null;
  if (!kind || !order) return NextResponse.json({ error: "We could not find that order." }, { status: 404 });
  const customer = await currentCustomer();
  const allowed = tokenMatches(order, typeof body.token === "string" ? body.token : null) || (customer !== null && customer.email.toLowerCase() === order.email.toLowerCase());
  if (!allowed) return NextResponse.json({ error: "We could not find that order." }, { status: 404 });
  const outcome = await submitOrderRequest(order, kind, typeof body.reason === "string" ? body.reason : "");
  return NextResponse.json(outcome.ok ? { ok: true, instant: outcome.instant, message: outcome.message } : { error: outcome.message }, { status: outcome.ok ? 200 : 400 });
}
