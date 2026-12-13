"use client";

import { useState } from "react";
import Link from "next/link";
import type { ProductVariantSummary } from "@/lib/catalog";
import type { FulfillmentInfo } from "@/lib/fulfillment";
import { useProductVariantFocus } from "@/components/product-variant-context";
import { VariantPicker } from "@/components/variant-picker";
import { BUY_NOW_EVENT, ProductPurchaseActions } from "@/components/product-purchase-actions";
import { useSaved } from "@/components/saved-context";

export function ProductDetailPanel({ product, recentlyAdded, returnDays = 30 }: { product: { id: string; slug: string; title: string; brandName: string; brandSlug: string; price: number; compareAtPrice?: number; primaryImage: string; sourceUrl: string; stockStatus: "in_stock" | "sold_out"; isPreorder: boolean; resaleEnabled?: boolean; variantCount: number; variants: ProductVariantSummary[]; colors: string[]; sizes: string[]; description: string; category: string; streetCategory?: string; tags: string[]; lastSyncedAt: string; fulfillment?: FulfillmentInfo }; recentlyAdded: boolean; returnDays?: number }) {
  const { selectedVariant } = useProductVariantFocus();
  const { isSaved, toggle } = useSaved();
  const price = selectedVariant?.price ?? product.price;
  const offered = product.resaleEnabled !== false;
  const available = offered && product.stockStatus === "in_stock" && selectedVariant?.available !== false;
  const saved = isSaved(product.slug);
  const [copied, setCopied] = useState(false);

  function toggleSaved() {
    toggle({
      productId: product.id,
      slug: product.slug,
      title: product.title,
      brandName: product.brandName,
      brandSlug: product.brandSlug,
      price,
      image: product.primaryImage,
      sourceUrl: product.sourceUrl,
    });
  }

  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${product.title} - ${product.brandName}`, url });
        return;
      }
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // The shopper closed the share sheet, or the browser refused to copy: nothing to say.
    }
  }

  return <aside className="product-info">
    <p className="brand product-brand"><Link href={`/brands/${product.brandSlug}`}>{product.brandName} →</Link></p>
    <h1>{product.title}</h1>
    <div className="product-price-row"><p className="price product-live-price">${price.toFixed(2)}</p>{product.compareAtPrice && product.compareAtPrice > price ? <p className="product-compare-price">${product.compareAtPrice.toFixed(2)}</p> : null}</div>
    <div className="product-status-row"><span className={`status${available ? "" : " product-status-sold"}`}>{!offered ? "Not available right now" : available ? "In stock" : "Sold out"}{offered && product.isPreorder ? " · Pre-order" : ""}</span>{recentlyAdded ? <span className="status product-status-new">Just added</span> : null}</div>
    <DeliveryInfo info={product.fulfillment} available={available} />
    {offered ? <VariantPicker variants={product.variants} colors={product.colors} sizes={product.sizes} /> : null}
    {offered ? <ProductPurchaseActions product={product} optionLabel={product.sizes.length ? "size" : "option"} /> : <p className="product-delivery-note">We can&apos;t take orders for {product.brandName} right now. <Link href="/catalog">Keep browsing</Link></p>}
    <div className="product-utility-actions"><button type="button" onClick={toggleSaved}>{saved ? "Saved ✓" : "Save item"}</button><button type="button" onClick={() => void share()}>{copied ? "Link copied" : "Share"}</button></div>
    <div className="product-accordions">
      <details open><summary>Description</summary><p style={{ whiteSpace: "pre-line" }}>{product.description || "No description yet."}</p></details>
      <details><summary>Details</summary><p>{[product.streetCategory ?? product.category, product.colors.length ? `Colors: ${product.colors.join(", ")}` : null, product.sizes.length ? `Sizes: ${product.sizes.join(", ")}` : null].filter(Boolean).join(" · ") || "No extra details."}</p></details>
      <details><summary>Shipping & returns</summary><p>Shipping is worked out at checkout from your address. Each brand ships its own items, so a mixed cart can arrive in more than one package. You can return unused items within {returnDays} days for a refund; you cover the return shipping. <Link href="/returns">Full policy</Link></p></details>
    </div>
    {available ? <div className="mobile-purchase-bar"><div><span>{selectedVariant?.label || product.brandName}</span><strong>${price.toFixed(2)}</strong></div><button type="button" onClick={() => window.dispatchEvent(new CustomEvent(BUY_NOW_EVENT))} aria-label={`Buy ${product.title} now`}>{selectedVariant || product.variantCount <= 1 ? (product.isPreorder ? "Pre-order" : "Buy now") : `Select ${product.sizes.length ? "size" : "option"}`}</button></div> : null}
  </aside>;
}

/** What the shopper is told about when it will ship. Claims only what the brand's own text supports. */
function DeliveryInfo({ info, available }: { info?: FulfillmentInfo; available: boolean }) {
  if (!available) return null;
  const heading = info?.type === "preorder" ? "Pre-order" : info?.type === "made_to_order" ? "Made to order" : "Shipping";
  const line = info?.note ?? "Shipping time and cost are shown at checkout.";
  return <div className={`product-delivery${info?.type === "preorder" || info?.type === "made_to_order" ? " product-delivery-preorder" : ""}`}>
    <p className="product-delivery-title">{heading}</p>
    <p className="product-delivery-note">{line}</p>
    {info?.type === "preorder" ? <p className="product-delivery-fine">Pre-orders ship after the brand’s production run, so your order may arrive later than in-stock items. You can cancel any time before it ships.</p> : null}
  </div>;
}
