import { NextRequest, NextResponse } from "next/server";
import { supabaseRest } from "@/lib/supabase-rest";
import { verifyStripeSignature } from "@/lib/stripe-api";
import { handleStripeEvent, type StripeEvent } from "@/lib/stripe-webhook";

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret)) return NextResponse.json({ error: "bad signature" }, { status: 400 });
  let event: StripeEvent;
  try { event = JSON.parse(raw) as StripeEvent; } catch { return NextResponse.json({ error: "bad payload" }, { status: 400 }); }
  try {
    const result = await handleStripeEvent(event, {
      patch: (path, body) => supabaseRest<unknown[]>(path, { method: "PATCH", body, noStore: true, prefer: "return=representation" }),
    });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    // A non-2xx makes Stripe retry; the status guards in handleStripeEvent make retries safe.
    console.error("stripe webhook failed", event.id, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
