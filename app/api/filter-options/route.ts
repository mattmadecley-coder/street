import { NextResponse } from "next/server";
import { getAllBrands, getNotForSaleBrandSlugs } from "@/lib/catalog-store";

export async function GET() {
  const [all, notForSale] = await Promise.all([getAllBrands(), getNotForSaleBrandSlugs()]);
  const brands = all
    .filter((brand) => !notForSale.has(brand.slug))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ slug, name }) => ({ slug, name }));
  return NextResponse.json({ brands }, { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } });
}
