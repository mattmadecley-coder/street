import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { supabaseRest } from "@/lib/supabase-rest";
import { getShippingQuote, type ShippingQuote } from "@/lib/shipping-quote";
import { buildCheckoutPlan, buildSessionParams, type CartInput, type VariantRecord } from "@/lib/checkout-plan";
import { stripePost, stripeSecretKey } from "@/lib/stripe-api";

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * Creates a pending order and a Stripe Checkout Session. OFF unless STREET_CHECKOUT_ENABLED=1, so
 * deploying this code to production changes nothing. Prices come from the database, never from the client.
 */
export async function POST(request: NextRequest) {
  if (process.env.STREET_CHECKOUT_ENABLED !== "1") return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!stripeSecretKey()) return NextResponse.json({ error: "payments are not configured" }, { status: 503 });

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }

  const email = text(body.email, 200);
  const address = body.address as Record<string, unknown> | undefined;
  const shipTo = {
    name: text(address?.name, 120), line1: text(address?.line1, 160), line2: text(address?.line2, 160), city: text(address?.city, 80),
    province: text(address?.province, 60), zip: text(address?.zip, 12), country: "United States", phone: text(address?.phone, 30),
  };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !shipTo.name || !shipTo.line1 || !shipTo.city || !shipTo.province || !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) {
    return NextResponse.json({ error: "A valid email and a complete US shipping address are required." }, { status: 400 });
  }
  const cart: CartInput[] = (Array.isArray(body.items) ? body.items.slice(0, 40) : []).map((item) => ({
    brandSlug: text((item as Record<string, unknown>)?.brandSlug, 80), variantId: text((item as Record<string, unknown>)?.variantId, 40), quantity: Number((item as Record<string, unknown>)?.quantity),
  }));
  if (cart.some((item) => !/^[a-z0-9-]+$/.test(item.brandSlug) || !/^\d+$/.test(item.variantId))) return NextResponse.json({ error: "invalid items" }, { status: 400 });

  const records = cart.length
    ? await supabaseRest<VariantRecord[]>(
        `product_variants?select=external_id,title,price,available,products!inner(id,handle,title,description,tags,source_url,is_active,is_hidden,brands!inner(slug,name,store_url))&external_id=in.(${[...new Set(cart.map((item) => item.variantId))].join(",")})&products.is_active=eq.true&products.is_hidden=eq.false`,
        { noStore: true },
      ).catch(() => [] as VariantRecord[])
    : [];

  const quotes: Record<string, ShippingQuote> = {};
  for (const record of records) {
    const slug = record.products.brands.slug;
    if (quotes[slug]) continue;
    const brandItems = cart.filter((item) => item.brandSlug === slug).map((item) => ({ variantId: item.variantId, quantity: item.quantity }));
    if (!brandItems.length) continue;
    quotes[slug] = await getShippingQuote({ storeUrl: record.products.brands.store_url, items: brandItems, address: { country: shipTo.country, province: shipTo.province, zip: shipTo.zip } });
  }

  const preview = body.preview === true;
  const result = buildCheckoutPlan(cart, records, quotes, { acknowledgedPreorder: preview || body.acknowledgedPreorder === true });
  if (!result.ok) return NextResponse.json({ errors: result.errors }, { status: 422 });
  const { plan } = result;

  // Preview: what the shopper will pay before they enter card details. Writes nothing and never touches Stripe.
  if (preview) {
    return NextResponse.json({
      subtotalCents: plan.subtotalCents, shippingCents: plan.shippingCents, hasPreorder: plan.hasPreorder,
      brands: plan.brands.map((b) => ({
        brandName: b.brandName, streetSubtotalCents: b.streetSubtotalCents,
        shipping: { name: b.shipping.name, priceCents: b.shipping.priceCents, transitDaysMin: b.shipping.transitDaysMin, transitDaysMax: b.shipping.transitDaysMax },
        lines: b.lines.map((l) => ({ title: l.title, variantLabel: l.variantLabel, quantity: l.quantity, streetPriceCents: l.streetPriceCents, fulfillmentType: l.fulfillmentType, shipNote: l.shipNote })),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  }

  const orderId = randomUUID();
  const live = stripeSecretKey()!.startsWith("sk_live_");
  const write = (path: string, rows: unknown) => supabaseRest<unknown>(path, { method: "POST", body: rows, noStore: true, prefer: "return=minimal" });
  await write("orders", { id: orderId, email, ship_to: shipTo, subtotal_cents: plan.subtotalCents, shipping_cents: plan.shippingCents, markup_pct: plan.markupPct, preorder_acknowledged: plan.hasPreorder, stripe_livemode: live });
  await write("brand_orders", plan.brands.map((b) => ({ order_id: orderId, brand_slug: b.brandSlug, brand_subtotal_cents: b.brandSubtotalCents, brand_shipping_cents: b.shipping.priceCents, shipping_option_name: b.shipping.name })));
  await write("order_items", plan.brands.flatMap((b) => b.lines.map((l) => ({
    order_id: orderId, brand_slug: l.brandSlug, product_id: l.productId, variant_external_id: l.variantExternalId, title: l.title, variant_label: l.variantLabel || null, quantity: l.quantity,
    brand_price_cents: l.brandPriceCents, street_price_cents: l.streetPriceCents, source_url: l.sourceUrl, fulfillment_type: l.fulfillmentType, ship_note: l.shipNote,
  }))));

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin).replace(/\/$/, "");
  try {
    const session = await stripePost<{ id: string; client_secret: string }>("checkout/sessions", buildSessionParams(plan, { orderId, email, siteUrl, automaticTax: process.env.STRIPE_TAX_ENABLED === "1" }), `street-order-${orderId}`);
    await supabaseRest<unknown>(`orders?id=eq.${orderId}`, { method: "PATCH", body: { stripe_session_id: session.id }, noStore: true, prefer: "return=minimal" });
    return NextResponse.json({ clientSecret: session.client_secret, publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? "", orderId });
  } catch (error) {
    await supabaseRest<unknown>(`orders?id=eq.${orderId}`, { method: "PATCH", body: { status: "cancelled" }, noStore: true, prefer: "return=minimal" }).catch(() => undefined);
    console.error("stripe session failed", orderId, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "We couldn't start checkout. Please try again." }, { status: 502 });
  }
}
