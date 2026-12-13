"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useShopParams } from "@/components/use-shop-params";
import { BrandMultiSelect } from "@/components/brand-multi-select";
import { brandSlugsOf, MAX_BRAND_FILTERS } from "@/lib/catalog-params";
import { STREET_TAXONOMY, categoriesForGroup, typesForCategory } from "@/lib/street-taxonomy";

const colors = ["black","white","gray","grey","blue","navy","green","army","brown","tan","cream","red","purple","yellow","pink","camo"];
const sizes = ["XXS","XS","S","M","L","XL","XXL","S/M","L/XL","One Size","4","4.5","5","5.5","6","6.5","7","7.5","8","8.5","9","9.5","10","10.5","11","11.5","12","13","14","26","28","29","30","31","32","33","34","36","38","40","42"];
type BrandOption = { slug: string; name: string };

export function MobileCatalogFilters() {
  const searchParams = useShopParams();
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const currentGroup = searchParams.get("group") ?? "";
  const currentCategory = searchParams.get("category") ?? "";
  const [group, setGroup] = useState(currentGroup);
  const [category, setCategory] = useState(currentCategory);

  // This component lives in catalog/layout.tsx, so it mounts once and
  // persists across client-side navigations between category pages (e.g.
  // Shop All -> Apparel -> Tops via the sidebar's <Link>s). Its group/
  // category state above only reflected the URL at that first mount, so
  // drilling into a specific category afterward left the filter panel (and
  // whatever it submitted on Apply) stuck showing/using the group-level
  // "All <group>" state instead of the category actually being browsed.
  // Resync whenever the URL's own group/category actually changes.
  useEffect(() => { setGroup(currentGroup); setCategory(currentCategory); }, [currentGroup, currentCategory]);

  useEffect(() => setMounted(true), []);
  useEffect(() => { fetch("/api/filter-options").then((response) => response.ok ? response.json() : { brands: [] }).then((data) => setBrands(data.brands ?? [])).catch(() => setBrands([])); }, []);
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", close); };
  }, [open]);

  const categories = useMemo(() => group ? categoriesForGroup(group) : [], [group]);
  const types = useMemo(() => group && category ? typesForCategory(group, category) : [], [group, category]);
  const keys = ["brand","group","category","type","color","size","min","max","sort","sale"];
  const activeCount = keys.filter((key) => searchParams.get(key)).length + (searchParams.get("availability") === "all" ? 1 : 0);

  const drawer = open ? (
    <div className="mobile-filter-layer">
      <button className="mobile-filter-backdrop" type="button" aria-label="Close filters" onClick={() => setOpen(false)} />
      <aside className="mobile-filter-drawer" role="dialog" aria-modal="true" aria-label="Catalog filters">
        <div className="mobile-filter-head"><div><p className="eyebrow">Shop all</p><h2>Filters</h2></div><button type="button" onClick={() => setOpen(false)} aria-label="Close filters">×</button></div>
        <form action="/catalog" className="mobile-filter-form">
          <input type="hidden" name="q" value={searchParams.get("q") ?? ""} />
          <label>Category group<select name="group" value={group} onChange={(event) => { setGroup(event.target.value); setCategory(""); }}><option value="">All categories</option>{Object.keys(STREET_TAXONOMY).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          {group ? <label>Category<select name="category" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All {group}</option>{categories.map((value) => <option key={value} value={value}>{value}</option>)}</select></label> : null}
          {group && category && types.length ? <label>Type<select name="type" defaultValue={searchParams.get("type") ?? ""}><option value="">All types</option>{types.map((value) => <option key={value} value={value}>{value}</option>)}</select></label> : null}
          <input type="hidden" name="brand" value={picked.join(",")} />
          <BrandMultiSelect brands={brands} selected={picked} onChange={slugs => setPicked(slugs.slice(0, MAX_BRAND_FILTERS))} />
          {!searchParams.get("q") && <label className="mobile-sale"><input type="checkbox" name="sale" value="1" defaultChecked={searchParams.get("sale") === "1"} /> On sale</label>}
          <label>Availability<select name="availability" defaultValue={searchParams.get("availability") ?? "in_stock"}><option value="in_stock">In stock only</option><option value="all">Include sold out</option></select></label>
          <label>Sort<select name="sort" defaultValue={searchParams.get("sort") ?? ""}><option value="">Relevance</option><option value="newest">Newest</option><option value="best-sellers">Best sellers</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label>
          <div className="mobile-filter-row"><label>Minimum price<input name="min" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={searchParams.get("min") ?? ""} placeholder="$0" /></label><label>Maximum price<input name="max" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={searchParams.get("max") ?? ""} placeholder="Any" /></label></div>
          <label>Color<select name="color" defaultValue={searchParams.get("color") ?? ""}><option value="">Any color</option>{colors.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
          <label>Size<select name="size" defaultValue={searchParams.get("size") ?? ""}><option value="">Any size</option>{sizes.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <div className="mobile-filter-actions"><a href="/catalog">Clear all</a><button type="submit">Apply filters</button></div>
        </form>
      </aside>
    </div>
  ) : null;

  return <><button type="button" className="mobile-filter-trigger" onClick={() => { setPicked(brandSlugsOf(searchParams.get("brand"))); setGroup(currentGroup); setCategory(currentCategory); setOpen(true); }}><span>Filters{activeCount ? ` (${activeCount})` : ""}</span><span>☰</span></button>{mounted && drawer ? createPortal(drawer, document.body) : null}</>;
}
