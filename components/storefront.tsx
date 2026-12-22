import Link from "next/link";
import type { StreetProduct } from "@/lib/catalog";
import { SearchToggle } from "@/components/search-overlay";
import { CategoryMenu } from "@/components/category-menu";
import { ProductCardMedia } from "@/components/product-card-media";
import { CartNavLink } from "@/components/cart-nav-link";
import { SavedNavLink } from "@/components/saved-nav-link";
import { MobileNavigation } from "@/components/mobile-navigation";
import { getActiveCategorySummary } from "@/lib/catalog-store";
import { isProductRecentlyAdded } from "@/lib/recent-products";
import { cleanTitle } from "@/lib/product-text";

const RECENT_PRODUCT_MS = 24 * 60 * 60_000;
export function isRecentlyAdded(createdAt?: string): boolean {
  if (!createdAt) return false;
  const timestamp = new Date(createdAt).getTime();
  return Number.isFinite(timestamp) && Date.now() - timestamp >= 0 && Date.now() - timestamp <= RECENT_PRODUCT_MS;
}

export async function Header() {
  const categorySummary = await getActiveCategorySummary();
  return (
    <header className="header">
      <Link href="/" className="wordmark" aria-label="Street home">STREET</Link>
      <nav className="nav desktop-nav" aria-label="Primary navigation">
        <Link href="/catalog">Shop all</Link>
        <CategoryMenu summary={categorySummary} />
        <Link href="/catalog?sort=newest">New in</Link>
        <Link href="/brands">Brands</Link>
      </nav>
      <div className="header-actions">
        <div className="mobile-cart-link"><CartNavLink /></div>
        <SearchToggle />
        <div className="desktop-cart-link"><SavedNavLink /><Link href="/account">Account</Link><CartNavLink /></div>
        <MobileNavigation categorySummary={categorySummary} />
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer footer-expanded">
      <div className="footer-columns">
        <div>
          <Link href="/" className="footer-wordmark">STREET</Link>
          <p className="footer-note">Independent streetwear, all in one place. Worldwide shipping and easy returns.</p>
        </div>
        <div>
          <p className="footer-heading">Explore</p>
          <Link href="/catalog">Shop all</Link>
          <Link href="/catalog?sort=newest">New in</Link>
          <Link href="/brands">Brands</Link>
          <Link href="/saved">Saved</Link>
          <Link href="/cart">Cart</Link>
          <Link href="/account">Sign in</Link>
        </div>
        <div>
          <p className="footer-heading">Help</p>
          <Link href="/help">Help &amp; FAQ</Link>
          <Link href="/track-order">Track an order</Link>
          <Link href="/returns">Shipping &amp; returns</Link>
          <Link href="/size-guide">Size guide</Link>
          <Link href="/contact">Contact</Link>
          <Link href="/about">About</Link>
          <Link href="/brands/apply">Apply to be on Street</Link>
          <div className="footer-inline-links"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></div>
        </div>
      </div>
      <div className="footer-bottom">© {new Date().getFullYear()} Street. Street is an independent store. Brand names belong to their owners and are used only to describe the products we sell.</div>
    </footer>
  );
}

export async function ProductCard({ product, searchQuery, priority = false, position, sourceComponent }: { product: StreetProduct; searchQuery?: string; priority?: boolean; position?: number; sourceComponent?: string }) {
  // Only treat this as a "second image" when it's actually a different photo.
  // Some products only have one real image but it ends up duplicated into
  // both image slots by the source import — without this check that still
  // looked like a two-image product, so the card would preload and "swap" to
  // a second image identical to the first: pointless work, and it reads as a
  // phantom hover-swap glitch on what's really a single-image item.
  const secondImage = product.images.length > 1 && product.images[1] !== product.primaryImage ? product.images[1] : null;
  const href = searchQuery ? `/products/${product.slug}?sq=${encodeURIComponent(searchQuery)}` : `/products/${product.slug}`;
  const recentlyAdded = product.createdAt ? isRecentlyAdded(product.createdAt) : await isProductRecentlyAdded(product.id);
  const component = sourceComponent ?? (searchQuery ? "search_results" : "product_grid");
  const analyticsMetadata = JSON.stringify({ productSlug: product.slug, productTitle: product.title });
  return (
    <Link
      href={href}
      className="product-card"
      data-analytics-event="product_click"
      data-analytics-hover="product_card"
      data-analytics-component={component}
      data-analytics-position={position}
      data-analytics-product={product.id}
      data-analytics-brand={product.brandSlug}
      data-analytics-query={searchQuery}
      data-analytics-metadata={analyticsMetadata}
      data-product-impression
      data-product-id={product.id}
      data-product-slug={product.slug}
      data-product-title={product.title}
      data-brand-slug={product.brandSlug}
      data-source-component={component}
      data-position={position}
    >
      <div className="card-image">
        <ProductCardMedia primaryImage={product.primaryImage} secondImage={secondImage} title={cleanTitle(product.title, product.brandName)} priority={priority} />
        {recentlyAdded ? <span className="badge badge-recent">Just added</span> : null}
        {product.stockStatus === "sold_out" ? <span className="badge badge-stock" style={{ top: recentlyAdded ? 42 : 8 }}>Sold out</span> : null}
        {product.variantCount > 1 ? <span className="badge badge-variants">{product.sizes && product.sizes.length > 1 ? `${product.sizes.length} sizes` : `${product.variantCount} options`}</span> : null}
      </div>
      <p className="brand">{product.brandName}</p><p className="name">{cleanTitle(product.title, product.brandName)}</p>
      <div className="price-row">
        <p className="price">${product.price.toFixed(2)}</p>
        {product.compareAtPrice && product.compareAtPrice > product.price ? <p className="compare-price">${product.compareAtPrice.toFixed(2)}</p> : null}
      </div>
    </Link>
  );
}
