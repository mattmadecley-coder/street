import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header, Footer, ProductCard } from "@/components/storefront";
import { getPublicCollection } from "@/lib/collections-store";
import { getSeoLandingPage, getSeoLandingProducts } from "@/lib/seo-landing-pages";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const collection = await getPublicCollection(slug);
  if (collection) return { title: `${collection.title} | Street`, description: collection.subtitle ?? undefined, alternates: { canonical: `/collections/${slug}` }, robots: { index: true, follow: true } } satisfies Metadata;
  const page = await getSeoLandingPage(slug);
  if (!page) return {};
  return { title: `${page.title} | Street`, description: page.description, alternates: { canonical: `/collections/${page.slug}` }, robots: { index: true, follow: true } } satisfies Metadata;
}

export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const collection = await getPublicCollection(slug);
  const seoPage = collection ? null : await getSeoLandingPage(slug);
  if (!collection && !seoPage) return notFound();
  const seoProducts = seoPage ? await getSeoLandingProducts(seoPage) : null;
  const title = collection?.title ?? seoPage!.title;
  const subtitle = collection?.subtitle ?? seoPage!.description;
  const products = collection?.products ?? seoProducts?.products ?? [];
  if (!products.length) return notFound();

  return (
    <main>
      <Header />
      <div className="shell">
        <div className="catalog-top">
          <div>
            <p className="eyebrow" style={{ color: "rgba(16,16,16,.55)" }}>Collection</p>
            <h1>{title}</h1>
            {subtitle ? <p style={{ margin: "8px 0 0", fontSize: 14, color: "rgba(16,16,16,.65)", maxWidth: 560 }}>{subtitle}</p> : null}
          </div>
        </div>
        <p className="results">{products.length} piece{products.length === 1 ? "" : "s"}</p>
        <div className="grid">{products.map((product) => <ProductCard key={product.id} product={product} />)}</div>
      </div>
      <Footer />
    </main>
  );
}

