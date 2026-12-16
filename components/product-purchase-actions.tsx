"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart, type CartItem } from "@/components/cart-context";
import { useProductVariantFocus } from "@/components/product-variant-context";
import { trackStreetEvent } from "@/components/analytics-tracker";
import { NotifyMe } from "@/components/notify-me";

type PurchaseProduct = {
  id: string;
  slug: string;
  title: string;
  brandName: string;
  brandSlug: string;
  price: number;
  primaryImage: string;
  sourceUrl: string;
  stockStatus: "in_stock" | "sold_out";
  isPreorder?: boolean;
  variantCount: number;
};

/** Event the phone's bottom bar sends so it can share this component's Buy now without a second copy of its state. */
export const BUY_NOW_EVENT = "street:buy-now";

export function ProductPurchaseActions({ product, optionLabel = "size" }: { product: PurchaseProduct; optionLabel?: string }) {
  const { items, addItem } = useCart();
  const router = useRouter();
  const { selectedVariant } = useProductVariantFocus();
  const [added, setAdded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showSticky, setShowSticky] = useState(false);
  const requiresVariant = product.variantCount > 1;
  // A product without a stored variant is not safely purchasable. Shopify
  // still supplies one default variant for one-size items; zero variants here
  // means the catalog sync did not capture the brand's options yet. Never ask
  // the shopper to type a size into a free-form note: Street cannot verify,
  // price, or ship that request reliably.
  const missingVariantData = product.variantCount === 0;
  const selectedUnavailable = Boolean(selectedVariant && !selectedVariant.available);
  const soldOut = product.stockStatus === "sold_out" || selectedUnavailable || missingVariantData;
  const needsPick = requiresVariant && !selectedVariant;

  const actionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = actionsRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setShowSticky(!entry.isIntersecting), { threshold: 0.1 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const buildItem = useCallback((reason: "add" | "buy"): Omit<CartItem, "key" | "quantity"> | null => {
    if (requiresVariant && !selectedVariant) {
      void trackStreetEvent("add_to_cart_blocked", { productId: product.id, brandSlug: product.brandSlug, sourceComponent: "product_page", metadata: { reason: "variant_required", action: reason } });
      window.dispatchEvent(new CustomEvent("street:cart-needs-variant"));
      document.getElementById("product-option-select")?.focus();
      return null;
    }
    if (soldOut) return null;
    return {
      productId: product.id,
      slug: product.slug,
      title: product.title,
      brandName: product.brandName,
      brandSlug: product.brandSlug,
      price: selectedVariant?.price ?? product.price,
      image: selectedVariant?.imageUrl || product.primaryImage,
      sourceUrl: product.sourceUrl,
      variantId: selectedVariant?.externalId,
      variantLabel: selectedVariant?.label,
    };
  }, [product, requiresVariant, selectedVariant, soldOut]);

  function addToCart() {
    if (busy) return;
    const item = buildItem("add");
    if (!item) return;
    setBusy(true);
    addItem(item);
    void trackStreetEvent("add_to_cart", { productId: product.id, brandSlug: product.brandSlug, price: item.price, sourceComponent: "product_page", metadata: { variantId: item.variantId ?? null, variantLabel: item.variantLabel ?? null } });
    setAdded(true);
    window.setTimeout(() => setAdded(false), 2600);
    window.setTimeout(() => setBusy(false), 450);
  }

  const buyNow = useCallback(() => {
    if (busy) return;
    const item = buildItem("buy");
    if (!item) return;
    setBusy(true);
    const key = `${item.productId}:${item.variantId ?? "default"}`;
    // Already in the cart: leave its quantity alone. Otherwise put exactly one in.
    if (!items.some((entry) => entry.key === key)) addItem(item);
    void trackStreetEvent("buy_now", { productId: product.id, brandSlug: product.brandSlug, price: item.price, sourceComponent: "product_page", metadata: { variantId: item.variantId ?? null } });
    try { window.sessionStorage.setItem("street-checkout-entry", "buy_now"); } catch {}
    router.push("/checkout");
  }, [addItem, buildItem, busy, items, product, router]);

  useEffect(() => {
    const onBuy = () => buyNow();
    window.addEventListener(BUY_NOW_EVENT, onBuy);
    return () => window.removeEventListener(BUY_NOW_EVENT, onBuy);
  }, [buyNow]);

  if (soldOut) {
    return <>
      <div className="purchase-actions"><button type="button" className="cta" disabled><span>{missingVariantData ? "Temporarily unavailable" : "Sold out"}</span></button></div>
      {missingVariantData ? <p className="product-checkout-note">We&apos;re confirming this item&apos;s options and price with the brand. Please check back soon.</p> : <NotifyMe productId={product.id} variantId={selectedUnavailable ? selectedVariant?.externalId : undefined} label={selectedUnavailable ? selectedVariant?.label : undefined} />}
    </>;
  }

  return <>
    <div ref={actionsRef} className="purchase-actions">
      <button type="button" className="cta" data-mascot-target="shop-button" onClick={buyNow} aria-label={`Buy ${product.title} now`} disabled={busy}><span>{busy ? "Loading…" : needsPick ? `Select ${optionLabel}` : product.isPreorder ? "Pre-order now" : "Buy now"}</span></button>
      <button type="button" className="cta cta-secondary" onClick={addToCart} disabled={busy}><span>{busy ? "Adding…" : added ? "Added to cart" : "Add to cart"}</span><span>{added ? "✓" : "+"}</span></button>
    </div>
    {showSticky ? <div className="mobile-sticky-actions" aria-label="Purchase actions">
      <button type="button" className="cta" onClick={buyNow} disabled={busy}>{busy ? "Loading…" : needsPick ? `Select ${optionLabel}` : product.isPreorder ? "Pre-order" : "Buy now"}</button>
      <button type="button" className="cta cta-secondary" onClick={addToCart} disabled={busy}>{busy ? "Adding…" : "Add to cart"}</button>
    </div> : null}
    {added ? <div className="cart-toast" role="status" aria-live="polite">
      <div className="cart-toast-copy"><strong>Added to cart</strong><span>{product.title}{selectedVariant?.label ? ` · ${selectedVariant.label}` : ""}</span></div>
      <div className="cart-toast-actions"><a href="/cart">View cart</a><a className="cart-toast-checkout" href="/checkout">Checkout</a></div>
    </div> : null}
  </>;
}
