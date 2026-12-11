import { NextRequest, NextResponse } from "next/server";
import { supabaseRest } from "@/lib/supabase-rest";
import { evaluateCartItems, isUuid, isVariantId, type CartCheckInput, type LiveProduct, type LiveVariant } from "@/lib/cart-check";

/** Read-only: current price and availability for the lines in a shopper's browser-saved cart. Sends nothing to brands. */
export async function POST(request: NextRequest) {
  let body: { items?: unknown };
  try { body = await request.json() as { items?: unknown }; } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }
  const raw = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
  const items: CartCheckInput[] = [];
  for (const entry of raw) {
    const value = entry as Record<string, unknown>;
    const productId = value?.productId;
    const variantId = value?.variantId;
    const key = typeof value?.key === "string" ? value.key.slice(0, 120) : "";
    const price = Number(value?.price);
    if (!key || !isUuid(productId) || !Number.isFinite(price) || (variantId !== undefined && variantId !== null && !isVariantId(variantId))) continue;
    items.push({ key, productId, variantId: typeof variantId === "string" ? variantId : undefined, price });
  }
  if (!items.length) return NextResponse.json({ results: {} }, { headers: { "Cache-Control": "no-store" } });
  const ids = [...new Set(items.map((item) => item.productId))].join(",");
  try {
    const [products, variants] = await Promise.all([
      supabaseRest<LiveProduct[]>(`products?select=id,price,stock_status,is_active,is_hidden&id=in.(${ids})`, { noStore: true }),
      supabaseRest<LiveVariant[]>(`product_variants?select=product_id,external_id,price,available&product_id=in.(${ids})&limit=2000`, { noStore: true }),
    ]);
    return NextResponse.json({ results: evaluateCartItems(items, products, variants) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // The cart still works from its saved prices; the page simply shows no notes.
    return NextResponse.json({ error: "check unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
