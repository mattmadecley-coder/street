import { TaxUnavailable } from "@/lib/stripe-tax";
import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { computeQuote } from "@/lib/checkout-data";
import { publicQuote } from "@/lib/checkout-public";
import { stripeMode } from "@/lib/stripe-api";

export const dynamic = "force-dynamic";

/** The price of a cart, worked out on the server: items, shipping to the address given, total. */
export async function POST(request: Request) {
  if (rateLimited(`quote:${clientIp(request)}`, 90, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Wait a moment." }, { status: 429 });
  }
  let body: { items?: unknown; destination?: unknown; retry?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  try {
    const { quote, settings } = await computeQuote(body.items, body.destination, { freshShipping: body.retry === true });
    return NextResponse.json({
      quote: publicQuote(quote),
      checkoutOpen: settings.checkoutEnabled,
      returnDays: settings.returnDays,
      testMode: stripeMode() === "test" && settings.testModeBanner,
      paymentsReady: stripeMode() !== null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TaxUnavailable) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error("Street quote failed", error);
    return NextResponse.json({ error: "We could not price your cart. Please try again." }, { status: 500 });
  }
}
