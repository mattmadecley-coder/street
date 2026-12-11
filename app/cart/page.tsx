"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CatalogImage } from "@/components/catalog-image";
import { useCart, type CartItem } from "@/components/cart-context";
import { brandCartLink, brandHandoffNote, buyNowTarget } from "@/lib/brand-cart-link";

type BrandGroup = { brandName: string; brandSlug: string; items: CartItem[]; subtotal: number; checkoutUrl: string; transfersCart: boolean };

// The per-brand cart link goes straight to the brand's Shopify cart permalink,
// so it carries its own copy of the Street attribution /api/out adds -- otherwise
// this one checkout path would be invisible in a brand's own store analytics.
// (The per-item Buy now links do go through /api/out, which accepts any https
// URL on the brand's own host, cart links included.)
function withStreetAttribution(url: string, campaign: string) {
  try {
    const withParams = new URL(url);
    if (!withParams.searchParams.has("utm_source")) withParams.searchParams.set("utm_source", "streetdotcom");
    if (!withParams.searchParams.has("utm_medium")) withParams.searchParams.set("utm_medium", "referral");
    if (!withParams.searchParams.has("utm_campaign")) withParams.searchParams.set("utm_campaign", campaign);
    return withParams.toString();
  } catch {
    return url;
  }
}

function brandCheckout(items: CartItem[]) {
  const link = brandCartLink(items[0].sourceUrl, items.map((item) => ({ variantId: item.variantId, quantity: item.quantity })));
  return { checkoutUrl: withStreetAttribution(link.url, "cart_checkout"), transfersCart: link.transfersCart };
}

function CartImageFallback() {
  return <span aria-hidden="true" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "rgba(16,16,16,.42)", fontSize: 9, fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase" }}>Image unavailable</span>;
}

export default function CartPage() {
  const { items, subtotal, setQuantity, removeItem, clear } = useCart();
  const groups = useMemo<BrandGroup[]>(() => {
    const grouped = new Map<string, CartItem[]>();
    for (const item of items) grouped.set(item.brandSlug, [...(grouped.get(item.brandSlug) ?? []), item]);
    return [...grouped.entries()].map(([brandSlug, brandItems]) => {
      const checkout = brandCheckout(brandItems);
      return { brandSlug, brandName: brandItems[0].brandName, items: brandItems, subtotal: brandItems.reduce((sum, item) => sum + item.price * item.quantity, 0), ...checkout };
    });
  }, [items]);

  return (
    <main className="cart-page shell">
      <div className="cart-head"><div><p className="eyebrow">Saved on Street</p><h1>Your cart</h1></div><Link href="/catalog" className="link-small">Keep shopping</Link></div>
      {!items.length ? (
        <div className="empty"><h2>Your cart is empty.</h2><p>Save products here while you browse across brands.</p><Link href="/catalog" className="cta cart-empty-cta"><span>Shop all</span><span>→</span></Link></div>
      ) : (
        <div className="cart-layout">
          <section className="cart-items">
            {groups.map((group) => (
              <section className="cart-brand-group" key={group.brandSlug}>
                <div className="cart-brand-head"><Link href={`/brands/${group.brandSlug}`}>{group.brandName}</Link><span>${group.subtotal.toFixed(2)}</span></div>
                {group.items.map((item) => (
                  <article className="cart-item" key={item.key}>
                    <Link href={`/products/${item.slug}`} className="cart-image">{item.image ? <CatalogImage src={item.image} widthHint={320} fallback={<CartImageFallback />} alt={item.title} fill sizes="140px" style={{ objectFit: "contain" }} /> : <CartImageFallback />}</Link>
                    <div className="cart-copy"><p className="brand"><Link href={`/brands/${item.brandSlug}`}>{item.brandName}</Link></p><h2><Link href={`/products/${item.slug}`}>{item.title}</Link></h2>{item.variantLabel ? <p className="cart-variant">{item.variantLabel}</p> : null}<p>${item.price.toFixed(2)}</p><button type="button" className="text-button" onClick={() => removeItem(item.key)}>Remove</button></div>
                    <div className="cart-quantity"><button type="button" onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label="Decrease quantity">−</button><span>{item.quantity}</span><button type="button" onClick={() => setQuantity(item.key, item.quantity + 1)} aria-label="Increase quantity">+</button></div>
                    <a className="cart-buy" href={`/api/out?to=${encodeURIComponent(buyNowTarget(item.sourceUrl, item.variantId, item.quantity))}&brand=${encodeURIComponent(item.brandSlug)}&product=${encodeURIComponent(item.slug)}&source=cart`} target="_blank" rel="noreferrer" data-analytics-event="outbound_click_intent" data-analytics-component="cart" data-analytics-product={item.productId} data-analytics-brand={item.brandSlug}>Buy this item ↗</a>
                  </article>
                ))}
              </section>
            ))}
          </section>
          <aside className="cart-summary"><p className="eyebrow">Cart summary</p><div><span>Estimated subtotal</span><strong>${subtotal.toFixed(2)}</strong></div><p>Street does not process checkout yet. Each brand handles its own payment, shipping, and returns.{groups.length > 1 ? ` You will check out separately with each of the ${groups.length} brands below.` : ""}</p><div className="brand-checkouts">{groups.map((group) => <a key={group.brandSlug} className="brand-checkout" href={group.checkoutUrl} target="_blank" rel="noreferrer" data-analytics-event="cart_checkout_click" data-analytics-component="cart" data-analytics-brand={group.brandSlug} data-analytics-metadata={JSON.stringify({ itemCount: group.items.length, subtotal: group.subtotal, transfersCart: group.transfersCart })}><span><strong>Checkout on {group.brandName}</strong><small>{brandHandoffNote(group.brandName, group.items.length, group.transfersCart)}</small></span><span>${group.subtotal.toFixed(2)} ↗</span></a>)}</div><button type="button" className="text-button" onClick={clear}>Clear cart</button></aside>
        </div>
      )}
    </main>
  );
}
