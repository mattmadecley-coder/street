// Links from Street to a brand's own store (Street does not take payment; see the cart page).

/** A Shopify variant id: plain digits (11+ digits in practice) or a gid. Anything else (a handle, a SKU) cannot be used in a cart link. */
export function shopifyVariantNumericId(variantId?: string | null): string | undefined {
  const match = variantId?.trim().match(/^(?:gid:\/\/shopify\/ProductVariant\/)?(\d{6,})$/);
  return match?.[1];
}

function originOf(url: string): string | null {
  try { return new URL(url).origin; } catch { return null; }
}

export type CartLine = { variantId?: string | null; quantity: number };

/** One brand's cart link: carries every line when each has a Shopify variant id, otherwise the brand home page (`transfersCart: false`). */
export function brandCartLink(sourceUrl: string, lines: CartLine[]): { url: string; transfersCart: boolean } {
  const origin = originOf(sourceUrl) ?? sourceUrl;
  const ids = lines.map((line) => ({ id: shopifyVariantNumericId(line.variantId), quantity: Math.max(1, Math.floor(line.quantity) || 1) }));
  const transfersCart = ids.length > 0 && ids.every((line) => Boolean(line.id));
  return { url: transfersCart ? `${origin}/cart/${ids.map((line) => `${line.id}:${line.quantity}`).join(",")}` : origin, transfersCart };
}

/** "Buy now": the exact chosen option in the brand's cart when we know it, otherwise the brand's product page as before. */
export function buyNowTarget(productUrl: string, variantId?: string | null, quantity = 1): string {
  const origin = originOf(productUrl);
  const id = shopifyVariantNumericId(variantId);
  if (!origin || !id) return productUrl;
  return `${origin}/cart/${id}:${Math.max(1, Math.floor(quantity) || 1)}`;
}

/** The small line under "Checkout on {brand}": says what the shopper will find on the brand's site. */
export function brandHandoffNote(brandName: string, itemCount: number, transfersCart: boolean): string {
  if (transfersCart) return `${itemCount} item${itemCount === 1 ? "" : "s"} will be in ${brandName}'s cart \u00b7 opens in a new tab`;
  return `Your items will not carry over: opens ${brandName}'s site in a new tab, add them there again`;
}
