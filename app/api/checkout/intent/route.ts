import { TaxUnavailable } from "@/lib/stripe-tax";
import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { computeQuote } from "@/lib/checkout-data";
import { publicQuote } from "@/lib/checkout-public";
import { cancelUnpaidOrder, cleanEmail, cleanShipTo, createPendingOrder, getOrderById, tokenMatches, type Attribution } from "@/lib/orders";
import { createPaymentIntent } from "@/lib/payments";
import { stripeMode, stripePost } from "@/lib/stripe-api";
import { siteUrl } from "@/lib/order-emails";

export const dynamic = "force-dynamic";

const MIN_CHARGE_CENTS = 50;

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/**
 * Starts a payment: prices the cart again on the server, writes the unpaid order, and asks Stripe for the
 * payment. The browser only sends what was bought and where it goes; it can never set a price.
 */
export async function POST(request: Request) {
  if (rateLimited(`intent:${clientIp(request)}`, 12, 60_000)) {
    return NextResponse.json({ error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  }
  const mode = stripeMode();
  if (!mode) return NextResponse.json({ error: "Payments are not set up yet." }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }

  const email = cleanEmail(body.email);
  if (!email) return NextResponse.json({ error: "Enter a valid email address.", field: "email" }, { status: 400 });
  const shipTo = cleanShipTo(body.shipTo);
  if (!shipTo) return NextResponse.json({ error: "Enter your delivery address.", field: "address" }, { status: 400 });

  try {
    const { quote, settings, taxCalculationId } = await computeQuote(body.items, shipTo, { freshShipping: true });
    if (!settings.checkoutEnabled) return NextResponse.json({ error: "Checkout is closed right now. Please try again soon.", quote: publicQuote(quote) }, { status: 409 });
    if (quote.issues.length) return NextResponse.json({ error: quote.issues[0].message, quote: publicQuote(quote) }, { status: 409 });
    if (quote.totalCents < MIN_CHARGE_CENTS) return NextResponse.json({ error: "The order total is too small to charge." }, { status: 400 });

    if (settings.taxMode === "stripe" && !taxCalculationId) throw new TaxUnavailable();
    const expected = Math.round(Number(body.expectedTotalCents));
    if (!Number.isFinite(expected) || expected !== quote.totalCents) {
      // Something moved (a price, the shipping cost). Show the new numbers and let the shopper confirm.
      return NextResponse.json({ error: "Your total changed. Please check it and pay again.", changed: true, quote: publicQuote(quote) }, { status: 409 });
    }
    const acks = (body.acks && typeof body.acks === "object" ? body.acks : {}) as Record<string, unknown>;
    if (quote.hasPreorder && acks.preorder !== true) return NextResponse.json({ error: "Please confirm you understand pre-order and made-to-order items ship later.", field: "preorder" }, { status: 400 });
    if (quote.dutiesApply && acks.duties !== true) return NextResponse.json({ error: "Please confirm you will pay any import duties and taxes on delivery.", field: "duties" }, { status: 400 });

    // A shopper who changed something and pays again leaves an unpaid order behind; close it first.
    const resume = (body.resume && typeof body.resume === "object" ? body.resume : null) as { orderId?: unknown; token?: unknown } | null;
    if (resume && typeof resume.orderId === "string" && typeof resume.token === "string") {
      const previous = await getOrderById(resume.orderId);
      if (previous && previous.status === "pending" && tokenMatches(previous, resume.token)) {
        await cancelUnpaidOrder(previous.id, "replaced by a new attempt");
        if (previous.stripe_payment_intent_id) {
          await stripePost(`payment_intents/${previous.stripe_payment_intent_id}/cancel`, {}, `cancel-${previous.id}`).catch(() => undefined);
        }
      }
    }

    const attributionRaw = (body.attribution && typeof body.attribution === "object" ? body.attribution : {}) as Record<string, unknown>;
    const attribution: Attribution = {
      anonymousUserId: text(attributionRaw.anonymousUserId, 80) || null,
      sessionId: text(attributionRaw.sessionId, 80) || null,
      utmSource: text(attributionRaw.utmSource, 80) || null,
      utmMedium: text(attributionRaw.utmMedium, 80) || null,
      utmCampaign: text(attributionRaw.utmCampaign, 120) || null,
    };

    const created = await createPendingOrder({
      quote,
      email,
      shipTo,
      note: text(body.note, 600).trim(),
      preorderAcknowledged: acks.preorder === true,
      dutiesAcknowledged: acks.duties === true,
      livemode: mode === "live",
      markupPct: settings.markupPct,
      attribution,
    });
    try {
      const intent = await createPaymentIntent({ taxCalculationId, id: created.orderId, orderNumber: created.orderNumber, totalCents: quote.totalCents, email, shipTo, itemCount: quote.lines.reduce((sum, line) => sum + line.quantity, 0) });
      if (!intent.client_secret) throw new Error("Stripe returned no client secret.");
      const returnUrl = `${siteUrl()}/checkout/success?order=${encodeURIComponent(created.orderNumber)}&t=${encodeURIComponent(created.accessToken)}`;
      return NextResponse.json({ clientSecret: intent.client_secret, orderId: created.orderId, orderNumber: created.orderNumber, token: created.accessToken, returnUrl });
    } catch (error) {
      await cancelUnpaidOrder(created.orderId, "could not start the payment");
      console.error("Street payment start failed", error);
      return NextResponse.json({ error: "We could not start the payment. Please try again." }, { status: 502 });
    }
  } catch (error) {
    if (error instanceof TaxUnavailable) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error("Street checkout failed", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
