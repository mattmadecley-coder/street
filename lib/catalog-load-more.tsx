"use server";

import type { ReactNode } from "react";
import { ProductCard } from "@/components/storefront";
import { CATALOG_PAGE_SIZE, getCatalogPage } from "@/lib/catalog-page";
import { sanitizeCatalogParams } from "@/lib/catalog-params";

function numberOrUndefined(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * "Show more" on the shop page: the next page of products for the same filters,
 * already drawn as product cards so the browser can append them in place.
 */
export async function loadMoreProducts(rawParams: Record<string, string>, rawPage: number): Promise<{ cards: ReactNode[]; hasMore: boolean }> {
  const params = sanitizeCatalogParams(rawParams);
  const page = Math.min(Math.max(2, Math.floor(Number(rawPage)) || 2), 400);
  const result = await getCatalogPage({
    page,
    q: params.q,
    brand: params.brand,
    group: params.group,
    category: params.category,
    type: params.type,
    detail: params.detail,
    color: params.color,
    size: params.size,
    availability: params.availability,
    min: numberOrUndefined(params.min),
    max: numberOrUndefined(params.max),
    sort: params.sort,
  });
  // A page past the end comes back as the last page again; treat that as "no more".
  if (!result || result.page !== page || !result.products.length) return { cards: [], hasMore: false };
  const cards = result.products.map((product, index) => (
    <ProductCard key={product.id} product={product} searchQuery={params.q} position={(page - 1) * CATALOG_PAGE_SIZE + index + 1} />
  ));
  return { cards, hasMore: page * CATALOG_PAGE_SIZE < result.total };
}
