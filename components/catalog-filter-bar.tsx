"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ChangeEvent } from "react";
import { catalogHref, type CatalogParams } from "@/lib/catalog-params";

type BrandOption = { slug: string; name: string };

/**
 * Brand, stock and sort dropdowns that apply the moment they change.
 * Without JavaScript the Apply button still works as a normal form.
 */
export function CatalogFilterBar({ params, brands }: { params: CatalogParams; brands: BrandOption[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function change(key: "brand" | "availability" | "sort") {
    return (event: ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value;
      const next: CatalogParams = { ...params, [key]: value || undefined };
      // "In stock" is the default, so it does not need to sit in the address.
      if (key === "availability" && value === "in_stock") delete next.availability;
      startTransition(() => router.push(catalogHref(next), { scroll: false }));
    };
  }

  const hidden = Object.entries(params).filter(([key, value]) => value && !["brand", "availability", "sale", "sort", "page"].includes(key));

  function toggleSale(event: ChangeEvent<HTMLInputElement>) {
    const next: CatalogParams = { ...params, sale: event.target.checked ? "1" : undefined };
    startTransition(() => router.push(catalogHref(next), { scroll: false }));
  }

  return (
    <form className={`filters filters-instant${pending ? " is-pending" : ""}`} action="/catalog" aria-busy={pending}>
      <label className="sr-only" htmlFor="filter-brand">Brand</label>
      <select id="filter-brand" name="brand" value={params.brand ?? ""} onChange={change("brand")}>
        <option value="">All brands</option>
        {brands.map((brand) => <option value={brand.slug} key={brand.slug}>{brand.name}</option>)}
      </select>
      <label className="sr-only" htmlFor="filter-availability">Availability</label>
      <select id="filter-availability" name="availability" value={params.availability === "all" ? "all" : "in_stock"} onChange={change("availability")}>
        <option value="in_stock">In stock</option>
        <option value="all">Include sold out</option>
      </select>
      <label className="sr-only" htmlFor="filter-sort">Sort by</label>
      <select id="filter-sort" name="sort" value={params.sort ?? ""} onChange={change("sort")}>
        <option value="">Relevance</option>
        <option value="best-sellers">Best sellers</option>
        <option value="newest">Newest</option>
        <option value="price-low">Price: low to high</option>
        <option value="price-high">Price: high to low</option>
      </select>
      {params.q ? null : <label className="filter-check"><input type="checkbox" name="sale" value="1" checked={params.sale === "1"} onChange={toggleSale} /> On sale</label>}
      {hidden.map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <noscript><button type="submit">Apply</button></noscript>
    </form>
  );
}
