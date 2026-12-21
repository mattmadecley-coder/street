import { shippingDetails } from "@/lib/product-shipping-schema";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Header, Footer, ProductCard, isRecentlyAdded } from "@/components/storefront";
import { ProductGallery } from "@/components/product-gallery";
import { ProductVariantProvider } from "@/components/product-variant-context";
import { ProductDetailPanel } from "@/components/product-detail-panel";
import { ProductSearchBackLink } from "./search-back-link";
import { getProduct, type StreetProduct } from "@/lib/catalog";
import { getRelatedProducts } from "@/lib/product-recommendations";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { cleanDescription, cleanTitle } from "@/lib/product-text";
import { isKeptOutOfStore } from "@/lib/store-rules";
import "./product-page.css";

export const revalidate = 3600;

// Render's free build machine runs out of memory pre-rendering every product
// page at build time (this catalog is large enough to exceed 8GB). Instead,
// build zero pages upfront and let each product page render on its first
// real visit, then get cached for `revalidate` seconds like any other ISR
// page. Same end-user behavior, no build-time memory spike.
export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const { product } = await getProduct(slug);
  if (!product) return {};
  const title = `${cleanTitle(product.title, product.brandName)} — ${product.brandName}`;
  const description = cleanDescription(product.description).replace(/\s+/g, " ").slice(0, 200) || `${cleanTitle(product.title, product.brandName)} by ${product.brandName}. Shipped worldwide, easy returns.`;
  return { title, description, alternates: { canonical: `/products/${product.slug}` }, openGraph: { title, description, type: "website", images: product.primaryImage ? [{ url: product.primaryImage }] : undefined }, twitter: { card: "summary_large_image", title, description, images: product.primaryImage ? [product.primaryImage] : undefined } };
}

async function RelatedProducts({ product }: { product: StreetProduct }) {
  const related = await getRelatedProducts(product, 8);
  if (!related.length) return null;
  return <section className="shell product-recommendations" aria-labelledby="related-products"><div className="section-head"><div><p className="eyebrow">Keep shopping</p><h2 id="related-products" className="section-title">{related.some((item) => item.brandSlug === product.brandSlug) ? `More from ${product.brandName}` : "You may also like"}</h2></div><Link className="link-small" href={`/brands/${product.brandSlug}`}>View brand</Link></div><div className="grid">{related.map((item, index) => <ProductCard key={item.id} product={item} position={index + 1} sourceComponent="product_recommendations" />)}</div></section>;
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [{ product: listed, source }, { returnDays }] = await Promise.all([getProduct(slug), getCommerceSettings({ cached: true })]);
  if (!listed || isKeptOutOfStore(listed.streetCategory ?? listed.category)) notFound();
  // What the shopper sees is tidied (repeated brand names, shouting, HTML leftovers); the stored text is not touched.
  const product = { ...listed, title: cleanTitle(listed.title, listed.brandName) || listed.title, description: cleanDescription(listed.description) };

  void source;
  const siteBase = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://streetdotcom.com").replace(/\/$/, "");
  const recentlyAdded = isRecentlyAdded(product.createdAt);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: product.description || undefined,
    image: product.images,
    sku: product.id,
    brand: { "@type": "Brand", name: product.brandName },
    category: product.streetCategory ?? product.category,
    offers: {
      shippingDetails: shippingDetails(product),
      "@type": "Offer",
      url: `${siteBase}/products/${product.slug}`,
      priceCurrency: "USD",
      price: product.price.toFixed(2),
      availability: product.resaleEnabled !== false && product.stockStatus === "in_stock" ? ((product.fulfillment ? product.fulfillment.type === "preorder" : product.isPreorder) ? "https://schema.org/PreOrder" : "https://schema.org/InStock") : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: "Street" },
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "US",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: returnDays,
        returnMethod: "https://schema.org/ReturnByMail",
        returnFees: "https://schema.org/ReturnShippingFees",
      },
    },
  };

  return <main className="product-page">
    <Header />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    <div hidden data-mascot-product data-analytics-product-view data-product-id={product.id} data-product-slug={product.slug} data-brand-slug={product.brandSlug} data-street-group={product.streetGroup ?? undefined} data-street-category={product.streetCategory ?? undefined} data-title={product.title} data-brand={product.brandName} data-price={product.price} data-stock={product.stockStatus} data-category={product.streetCategory ?? product.category} data-colors={product.colors.join("|")} />
    <ProductVariantProvider>
      <div className="shell product-shell">
        <nav className="product-breadcrumbs" aria-label="Breadcrumb"><Link href="/catalog">Shop</Link><span>/</span>{product.streetCategory || product.category ? <><Link href={`/catalog?category=${encodeURIComponent(product.streetCategory ?? product.category)}`}>{product.streetCategory ?? product.category}</Link><span>/</span></> : null}<span>{product.title}</span></nav>
        <Suspense fallback={null}><ProductSearchBackLink /></Suspense>
        <div className="product-layout">
          <ProductGallery images={product.images} title={product.title} />
          <ProductDetailPanel product={{ ...product, variants: product.variants ?? [] }} recentlyAdded={recentlyAdded} returnDays={returnDays} />
        </div>
      </div>
    </ProductVariantProvider>
    <Suspense fallback={null}><RelatedProducts product={product} /></Suspense>
    <Footer />
  </main>;
}
