import { NextResponse } from "next/server";
import { supabaseRest } from "@/lib/supabase-rest";
import { stripeWebhookSecret, verifyStripeSignature } from "@/lib/stripe-api";
import { settlePayment, recordRefund } from "@/lib/payments";
import { cancelUnpaidOrder, getOrderByPaymentIntent, recordOrderEvent } from "@/lib/orders";

export const dynamic = "force-dynamic";

type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };

const str = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" ? value : 0);

/** Stripe tells us what happened to a payment. Verified by signature; each event is handled once. */
export async function POST(request: Request) {
  const secret = stripeWebhookSecret();
  if (!secret) return NextResponse.json({ error: "Stripe webhook is not set up." }, { status: 503 });
  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret)) {
    return NextResponse.json({ error: "Bad signature." }, { status: 400 });
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(raw) as StripeEvent;
  } catch {
    return NextResponse.json({ error: "Bad payload." }, { status: 400 });
  }
  if (!event?.id || !event.type || !event.data?.object) return NextResponse.json({ error: "Bad payload." }, { status: 400 });

  const seen = await supabaseRest<Array<{ id: string }>>(`stripe_events?id=eq.${encodeURIComponent(event.id)}&select=id`, { noStore: true });
  if (seen.length) return NextResponse.json({ received: true, duplicate: true });

  try {
    await handle(event);
  } catch (error) {
    console.error("Street Stripe webhook failed", event.type, error);
    // 500 makes Stripe retry later; nothing was recorded as handled.
    return NextResponse.json({ error: "Could not process the event." }, { status: 500 });
  }
  await supabaseRest("stripe_events?on_conflict=id", { method: "POST", body: { id: event.id, type: event.type }, prefer: "resolution=ignore-duplicates,return=minimal", noStore: true });
  return NextResponse.json({ received: true });
}

async function handle(event: StripeEvent) {
  const object = event.data.object;
  switch (event.type) {
    case "payment_intent.succeeded":
      await settlePayment(str(object.id));
      return;
    case "payment_intent.payment_failed": {
      const order = await getOrderByPaymentIntent(str(object.id));
      const error = object.last_payment_error as { message?: string; code?: string } | null | undefined;
      if (order) await recordOrderEvent(order.id, "payment_failed", { message: error?.message ?? "", code: error?.code ?? "" });
      return;
    }
    case "payment_intent.canceled": {
      const order = await getOrderByPaymentIntent(str(object.id));
      if (order) await cancelUnpaidOrder(order.id, "payment cancelled in Stripe");
      return;
    }
    case "refund.created":
    case "refund.updated": {
      if (str(object.status) !== "succeeded" && event.type === "refund.updated") return;
      const order = await getOrderByPaymentIntent(str(object.payment_intent));
      if (order && num(object.amount) > 0) await recordRefund(order.id, str(object.id), num(object.amount), "Refunded in Stripe", "stripe");
      return;
    }
    case "charge.dispute.created": {
      const order = await getOrderByPaymentIntent(str(object.payment_intent));
      if (!order) return;
      await recordOrderEvent(order.id, "dispute_opened", { reason: str(object.reason), amount: num(object.amount) });
      await supabaseRest(`orders?id=eq.${order.id}&fulfillment_status=in.(queued,partially_placed,placed)`, { method: "PATCH", body: { fulfillment_status: "needs_attention" }, prefer: "return=minimal", noStore: true });
      return;
    }
    default:
      return;
  }
}
