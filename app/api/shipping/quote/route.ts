import { NextRequest, NextResponse } from "next/server";
import { supabaseRest } from "@/lib/supabase-rest";
import { getShippingQuote, type QuoteItem } from "@/lib/shipping-quote";

type BrandRow = { slug: string; store_url: string };

/**
 * POST { brandSlug, items: [{ variantId, quantity }], country, province?, zip }
 * One brand per request; a multi-brand cart makes one request per brand. Never charged to the shopper
 * until the checkout phase; this only reports what the brand would charge to ship.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }

  const brandSlug = typeof body.brandSlug === "string" ? body.brandSlug.trim() : "";
  const zip = typeof body.zip === "string" ? body.zip.trim().slice(0, 12) : "";
  const country = typeof body.country === "string" ? body.country.trim().slice(0, 40) : "United States";
  const province = typeof body.province === "string" ? body.province.trim().slice(0, 40) : undefined;
  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 20) : [];
  const items: QuoteItem[] = rawItems.map((item) => ({ variantId: String((item as { variantId?: unknown })?.variantId ?? ""), quantity: Number((item as { quantity?: unknown })?.quantity) }));
  if (!/^[a-z0-9-]{1,80}$/.test(brandSlug) || !zip) return NextResponse.json({ error: "brandSlug and zip are required" }, { status: 400 });

  const rows = await supabaseRest<BrandRow[]>(`brands?select=slug,store_url&slug=eq.${encodeURIComponent(brandSlug)}&limit=1`).catch(() => [] as BrandRow[]);
  const brand = rows[0];
  if (!brand) return NextResponse.json({ error: "unknown brand" }, { status: 404 });

  const quote = await getShippingQuote({ storeUrl: brand.store_url, items, address: { country, province, zip } });
  return NextResponse.json(quote, { status: quote.status === "ok" ? 200 : 502, headers: { "Cache-Control": "no-store" } });
}
