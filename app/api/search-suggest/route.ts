import { NextResponse } from "next/server";
import { getCatalogPage } from "@/lib/catalog-page";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { cleanTitle } from "@/lib/product-text";

export const dynamic = "force-dynamic";

/** The few best product matches shown under the search box while someone types. */
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ products: [] });
  // Typing fires a lot of requests, so this allows far more than the form endpoints do.
  if (rateLimited(`suggest:${clientIp(request)}`, 90)) return NextResponse.json({ products: [] }, { status: 429 });

  const page = await getCatalogPage({ page: 1, q }).catch(() => null);
  const products = (page?.products ?? []).slice(0, 4).map((product) => ({
    title: cleanTitle(product.title, product.brandName) || product.title,
    brand: product.brandName,
    price: product.price,
    image: product.primaryImage,
    href: `/products/${product.slug}?sq=${encodeURIComponent(q)}`,
  }));
  return NextResponse.json({ products }, { headers: { "Cache-Control": "private, max-age=60" } });
}
