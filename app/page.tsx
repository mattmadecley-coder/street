import Link from "next/link";
import type { CSSProperties } from "react";
import styles from "./home.module.css";
import { Header, Footer, ProductCard } from "@/components/storefront";
import { CatalogImage } from "@/components/catalog-image";
import { HeroMedia } from "@/components/hero-media";
import { getCatalogPage } from "@/lib/catalog-page";
import { getCategoryDiverseProductShelf } from "@/lib/homepage-product-shelves";
import { getEffectiveHomepageSettings } from "@/lib/homepage-feature-schedule";
import { getHomepageBrandSummaries, getHomepageCategorySummaries } from "@/lib/homepage-summaries";
import { getActiveCollectionsForHomepage } from "@/lib/collections-store";
import { MEDIA_BLUR_DATA_URL } from "@/lib/media-placeholders";

// Scheduled homepage changes become visible within roughly one minute.
export const revalidate = 300;

export default async function HomePage() {
  const [settings, brands, categoryShowcase, newIn, under50, collections] = await Promise.all([
    getEffectiveHomepageSettings(),
    getHomepageBrandSummaries(),
    getHomepageCategorySummaries(8),
    getCategoryDiverseProductShelf({ sort: "newest", availability: "in_stock" }, { limit: 10, perBrandCap: 2, perCategoryCap: 2, poolPages: 4 }),
    getCategoryDiverseProductShelf({ max: 50, sort: "newest", availability: "in_stock" }, { limit: 10, perBrandCap: 2, perCategoryCap: 2, poolPages: 4 }),
    getActiveCollectionsForHomepage(),
  ]);
  const brandsWithStock = brands.filter((brand) => brand.productCount > 0);
  const featuredBrand = brandsWithStock.find((brand) => brand.slug === settings.featured_brand_slug) ?? brandsWithStock.find((brand) => brand.featured) ?? brandsWithStock[0];
  const featuredPage = featuredBrand ? await getCatalogPage({ brand: featuredBrand.slug, availability: "in_stock" }) : null;
  const featured = featuredPage?.products.slice(0, 6) ?? [];
  const heroVideoUrl = settings.hero_video_url || undefined;
  const heroImageUrl = settings.hero_image_url || undefined;
  const marqueeBrands = brandsWithStock;
  const marqueeCopies = Math.max(2, Math.ceil(12 / Math.max(1, marqueeBrands.length)));
  const repeatedMarqueeBrands = Array.from({ length: marqueeCopies }, () => marqueeBrands).flat();
  const marqueeStyle = {
    "--brand-marquee-shift": `-${100 / marqueeCopies}%`,
    "--brand-marquee-duration": `${Math.max(8, marqueeBrands.length * 3.2)}s`,
  } as CSSProperties;

  return (
    <main>
      <Header />
      <div className="shell">
        <section className={`hero ${styles.heroVideo}`}>
          <HeroMedia videoUrl={heroVideoUrl} imageUrl={heroImageUrl} className={styles.heroMedia} />
          <div className={styles.heroShade} aria-hidden="true" />
          <div className={styles.heroCopy}>
            <h1>Independent streetwear, all in one place.</h1>
            <Link href="/catalog" className={styles.heroButton}>Shop all</Link>
          </div>
          {featuredBrand ? <Link href={`/brands/${featuredBrand.slug}`} className={styles.brandSpotlight} aria-label={`View ${featuredBrand.name}`}><span className={styles.brandSpotlightLabel}>{settings.featured_brand_cta_label || "Shop this brand"}</span>{featuredBrand.logoUrl ? <CatalogImage src={featuredBrand.logoUrl} widthHint={360} fallback={<strong>{featuredBrand.name}</strong>} alt={featuredBrand.name} width={300} height={76} sizes="(max-width: 840px) 150px, 118px" className={styles.brandSpotlightLogo} style={featuredBrand.logoInvert ? { filter: "invert(1)" } : undefined} /> : <strong>{featuredBrand.name}</strong>}</Link> : null}
        </section>
        <ul className={styles.trustRow} aria-label="Why shop on Street">
          <li>Worldwide shipping</li>
          <li>30-day returns</li>
          <li>Secure payment</li>
        </ul>

        {featuredBrand && featured.length ? (
          <section className="section">
            <div className="section-head">
              <div>
                <p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Featured brand</p>
                <Link href={`/brands/${featuredBrand.slug}`} className={styles.featuredBrandTitle} aria-label={`Shop ${featuredBrand.name}`}><h2 className="section-title">{featuredBrand.name}</h2></Link>
              </div>
              <Link href={`/brands/${featuredBrand.slug}`} className="link-small">Shop this brand →</Link>
            </div>
            <div className={styles.featuredRail}>
              {featured.map((product, index) => <div className={styles.featuredRailItem} key={product.id}><ProductCard product={product} priority={index < 16} /></div>)}
              <Link href={`/brands/${featuredBrand.slug}`} className={styles.viewBrandCard} aria-label={`View all products from ${featuredBrand.name}`}>
                <span>Explore the full collection</span>
                <strong>{featuredBrand.name}</strong>
                <em>Shop the brand →</em>
              </Link>
            </div>
          </section>
        ) : null}

        {categoryShowcase.length ? <section className="section"><div className="section-head"><div><p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Browse</p><h2 className="section-title">Shop by category</h2></div></div><div className={styles.categoryGrid}>{categoryShowcase.map((item) => <Link key={`${item.group}-${item.category}`} href={`/catalog?group=${encodeURIComponent(item.group)}&category=${encodeURIComponent(item.category)}`} className={styles.categoryTile}>{item.imageUrl ? <CatalogImage src={item.imageUrl} widthHint={900} fallback={<div className={styles.categoryTileFallback} />} alt={item.category} fill loading="lazy" fetchPriority="low" sizes="(max-width: 840px) 50vw, 25vw" placeholder="blur" blurDataURL={MEDIA_BLUR_DATA_URL} /> : <div className={styles.categoryTileFallback} />}<span className={styles.categoryTileLabel}><strong>{item.category}</strong><em>{item.count.toLocaleString()} {item.count === 1 ? "item" : "items"}</em></span></Link>)}</div></section> : null}

        {collections.map((collection) => <section className="section" key={collection.slug}><div className="section-head"><div><p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Collection</p><h2 className="section-title">{collection.title}</h2></div><Link href={`/collections/${collection.slug}`} className="link-small">View collection</Link></div><div className="grid">{collection.products.slice(0, 8).map((product) => <ProductCard key={product.id} product={product} />)}</div></section>)}

        {newIn.length ? <section className="section"><div className="section-head"><div><p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Just landed</p><h2 className="section-title">New in</h2></div><Link href="/catalog?sort=newest" className="link-small">See all new in</Link></div><div className="grid">{newIn.map((product) => <ProductCard key={product.id} product={product} />)}</div></section> : null}
        {under50.length ? <section className="section"><div className="section-head"><div><p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Budget friendly</p><h2 className="section-title">Under $50</h2></div><Link href="/catalog?max=50" className="link-small">See all under $50</Link></div><div className="grid">{under50.map((product) => <ProductCard key={product.id} product={product} />)}</div></section> : null}

        {marqueeBrands.length ? <section className="section"><div className="section-head"><div><p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Independent labels</p><h2 className="section-title">Featured brands</h2></div><Link href="/brands" className="link-small">All brands</Link></div><div className={styles.brandMarqueeViewport}><div className={styles.brandMarqueeTrack} style={marqueeStyle}>{repeatedMarqueeBrands.map((brand, index) => {
          const isClone = index >= marqueeBrands.length;
          return <Link key={`${brand.slug}-${index}`} href={`/brands/${brand.slug}`} className={`${styles.brandMarqueeItem}${isClone ? ` ${styles.brandMarqueeClone}` : ""}`} aria-hidden={isClone || undefined} tabIndex={isClone ? -1 : undefined}>{brand.logoUrl ? <CatalogImage src={brand.logoUrl} widthHint={360} fallback={<strong>{brand.name}</strong>} alt={isClone ? "" : brand.name} width={260} height={80} sizes="160px" loading="lazy" style={brand.logoInvert ? { filter: "invert(1)" } : undefined} /> : <strong>{brand.name}</strong>}</Link>;
        })}</div></div></section> : null}
      </div>
      <section className="dark-section"><div className="dark-section-inner"><p className="eyebrow">Why Street</p><div><h2>One checkout for independent labels.</h2><p style={{ maxWidth: 520, margin: "26px 0 0", fontSize: 15, lineHeight: 1.55, color: "rgba(244,243,238,.75)" }}>Pay once and we place your order with each brand. Every order ships worldwide and can be returned within 30 days if unused.</p></div></div></section>
      <Footer />
    </main>
  );
}
