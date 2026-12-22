"use client";

import { useState } from "react";
import Link from "next/link";
import type { ProductVariantSummary } from "@/lib/catalog";
import type { FulfillmentInfo } from "@/lib/fulfillment";
import { useProductVariantFocus } from "@/components/product-variant-context";
import { VariantPicker } from "@/components/variant-picker";
import { ProductPurchaseActions } from "@/components/product-purchase-actions";
import {StoreRating,StoreReviews,useStoreReviews} from "@/components/store-reviews";
import { useSaved } from "@/components/saved-context";

export function ProductDetailPanel({ product, recentlyAdded, returnDays = 30 }: { product: { id: string; slug: string; title: string; brandName: string; brandSlug: string; price: number; compareAtPrice?: number; primaryImage: string; sourceUrl: string; stockStatus: "in_stock" | "sold_out"; isPreorder: boolean; resaleEnabled?: boolean; variantCount: number; variants: ProductVariantSummary[]; colors: string[]; sizes: string[]; description: string; category: string; streetCategory?: string; tags: string[]; lastSyncedAt: string; fulfillment?: FulfillmentInfo }; recentlyAdded: boolean; returnDays?: number }) {
  const reviews=useStoreReviews();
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
    <div className="product-price-row"><div className="product-price-values"><p className="price product-live-price">${price.toFixed(2)}</p>{product.compareAtPrice && product.compareAtPrice > price ? <p className="product-compare-price">${product.compareAtPrice.toFixed(2)}</p> : null}</div><StoreRating page={reviews.page}/></div>
    <div className="product-status-row"><span className={`status${available ? "" : " product-status-sold"}`}>{!offered ? "Not available right now" : available ? "In stock" : "Sold out"}{offered && (product.fulfillment ? product.fulfillment.type === "preorder" : product.isPreorder) ? " · Pre-order" : ""}</span>{recentlyAdded ? <span className="status product-status-new">Just added</span> : null}</div>
    {offered ? <VariantPicker variants={product.variants} colors={product.colors} sizes={product.sizes} /> : null}
    {offered ? <ProductPurchaseActions product={product} optionLabel={product.sizes.length ? "size" : "option"} /> : <p className="product-delivery-note">We can&apos;t take orders for {product.brandName} right now. <Link href="/catalog">Keep browsing</Link></p>}
    <DeliveryInfo info={product.fulfillment} available={available} returnDays={returnDays} />
    <div className="product-utility-actions"><button type="button" onClick={toggleSaved}>{saved ? "Saved ✓" : "Save item"}</button><button type="button" onClick={() => void share()}>{copied ? "Link copied" : "Share"}</button></div>
    <div className="product-accordions">
      <details open><summary>Description</summary><p style={{ whiteSpace: "pre-line" }}>{product.description || "No description yet."}</p></details>
      <details><summary>Details</summary><p>{[product.streetCategory ?? product.category, product.colors.length ? `Colors: ${product.colors.join(", ")}` : null, product.sizes.length ? `Sizes: ${product.sizes.join(", ")}` : null].filter(Boolean).join(" · ") || "No extra details."}</p></details>
      <details><summary>Shipping & returns</summary><p>Shipping is worked out at checkout from your address. Each brand ships its own items, so a mixed cart can arrive in more than one package. You can return unused items within {returnDays} days for a refund; you cover the return shipping. <Link href="/returns">Full policy</Link></p></details>
      <StoreReviews {...reviews}/>
    </div>
  </aside>;
}

/** Source-backed delivery and returns information, presented directly under purchase controls. */
function DeliveryInfo({ info, available, returnDays }: { info?: FulfillmentInfo; available: boolean; returnDays: number }) {
  if (!available) return null;
  const standard = "Shipping time and cost are shown at checkout";
  const specific = info?.note && info.note.replace(/\.$/,"") !== standard ? info.note : null;
  return <div className="product-delivery-benefits" aria-label="Shipping and returns">
    <div className="product-delivery-benefit">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h12v12H3zM15 9h4l3 4v4h-7M15 13h7"/><circle cx="7" cy="18" r="2" fill="var(--delivery-icon-fill, #f4f3ee)"/><circle cx="19" cy="18" r="2" fill="var(--delivery-icon-fill, #f4f3ee)"/></svg>
      <div><p>{standard}</p>{info?.type==="preorder"||info?.type==="made_to_order"?<span className="product-delivery-benefit-fine"><strong>{info.type==="preorder"?"Pre-order":"Made to order"}</strong></span>:null}{specific?<span className="product-delivery-benefit-fine">{specific}</span>:null}{info?.type==="preorder"?<span className="product-delivery-benefit-fine">Pre-orders ship after the brand’s production run. You can cancel before it ships.</span>:null}</div>
    </div>
    <div className="product-delivery-benefit">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/><path d="m9 12 2 2 4-4"/></svg>
      <div><p>{returnDays}-day returns guaranteed</p><span className="product-delivery-benefit-fine">For eligible unused, unworn items in original condition with tags; return shipping applies. <Link href="/returns">Full policy</Link></span></div>
    </div>
  </div>;
}
