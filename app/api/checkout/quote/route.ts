import { TaxUnavailable } from "@/lib/stripe-tax";
import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { cleanDestination, computeQuote, shippingOutcomeFor, type ShippingOutcome } from "@/lib/checkout-data";
import { normalizePostalCode } from "@/lib/checkout-destination";
import { publicQuote } from "@/lib/checkout-public";
import { stripeMode } from "@/lib/stripe-api";

export const dynamic = "force-dynamic";

type QuoteOutcome = ShippingOutcome | "http_error";

/** Privacy-safe operational event; no raw errors, destination, cart, or session identifier. */
function logQuote(request: Request, startedAt: number, outcome: QuoteOutcome) {
  if (request.signal.aborted || outcome === "not_requested") return;
  const durationMs = Math.min(120_000, Math.max(0, Math.round(performance.now() - startedAt)));
  console.info("street.shipping_quote", { outcome, durationMs });
}

/** The price of a cart, worked out on the server: items, shipping to the address given, total. */
export async function POST(request: Request) {
  const startedAt = performance.now();
  if (rateLimited("quote:" + clientIp(request), 90, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Wait a moment." }, { status: 429 });
  }
  let body: { items?: unknown; destination?: unknown; retry?: boolean };
  try {
    body = await request.json();
    if (!body || typeof body !== "object") throw new Error("invalid body");
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const destination = cleanDestination(body.destination);
  const addressed = normalizePostalCode(destination.country, destination.postalCode ?? "") !== null;
  try {
    const result = await computeQuote(body.items, body.destination, { freshShipping: body.retry === true });
    const { quote, settings } = result;
    const shippingOutcome = shippingOutcomeFor(quote, result.destination);
    logQuote(request, startedAt, shippingOutcome);
    return NextResponse.json({
      quote: publicQuote(quote, result.supportedCountries),
      shippingOutcome,
      checkoutOpen: settings.checkoutEnabled,
      returnDays: settings.returnDays,
      testMode: stripeMode() === "test" && settings.testModeBanner,
      paymentsReady: stripeMode() !== null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (addressed) logQuote(request, startedAt, "http_error");
    if (error instanceof TaxUnavailable) return NextResponse.json({ error: error.message }, { status: 503 });
    return NextResponse.json({ error: "We could not price your cart. Please try again." }, { status: 500 });
  }
}