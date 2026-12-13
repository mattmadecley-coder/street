import type { Metadata } from "next";
import { Header, Footer } from "@/components/storefront";
import { getBrandDirectory } from "@/lib/catalog-store";
import { BrandDirectory } from "./brand-directory";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Brands",
  description: "Independent streetwear brands, all in one place. Shop every label on Street with worldwide shipping and 30-day returns.",
  alternates: { canonical: "/brands" },
};

export default async function BrandsPage() {
  // Brands with nothing to buy yet are left out.
  const brands = (await getBrandDirectory())
    .filter((brand) => brand.productCount > 0)
    .map((brand) => ({ slug: brand.slug, name: brand.name, logoUrl: brand.logoUrl, logoInvert: brand.logoInvert, productCount: brand.productCount }));
  return (
    <main>
      <Header />
      <div className="shell">
        <div className="catalog-top"><div><h1>Brands</h1><p className="results">{brands.length} independent labels</p></div></div>
        <BrandDirectory brands={brands} />
      </div>
      <Footer />
    </main>
  );
}