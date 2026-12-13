"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type BrandOption = { slug: string; name: string };

/**
 * Pick one or more brands. Opens as a small list with a search box; every tick applies
 * straight away. Built on <details> so it opens, closes and reads out properly with a
 * keyboard and a screen reader.
 */
export function BrandMultiSelect({ brands, selected, onChange }: { brands: BrandOption[]; selected: string[]; onChange: (slugs: string[]) => void }) {
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function close(event: MouseEvent | KeyboardEvent) {
      const el = ref.current;
      if (!el?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") el.open = false;
      } else if (!el.contains(event.target as Node)) {
        el.open = false;
      }
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  const nameFor = useMemo(() => new Map(brands.map((brand) => [brand.slug, brand.name])), [brands]);
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? brands.filter((brand) => brand.name.toLowerCase().includes(needle)) : brands;
  }, [brands, search]);

  const label = selected.length === 0 ? "All brands" : selected.length === 1 ? (nameFor.get(selected[0]) ?? selected[0]) : `${selected.length} brands`;

  function toggle(slug: string) {
    onChange(selected.includes(slug) ? selected.filter((other) => other !== slug) : [...selected, slug]);
  }

  return (
    <details className="brand-multi" ref={ref}>
      <summary aria-label={`Brand: ${label}`}>{label}</summary>
      <div className="brand-multi-panel">
        <input
          type="search"
          className="brand-multi-search"
          placeholder="Search brands"
          aria-label="Search brands"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          autoComplete="off"
        />
        <ul className="brand-multi-list">
          {visible.map((brand) => (
            <li key={brand.slug}>
              <label>
                <input type="checkbox" checked={selected.includes(brand.slug)} onChange={() => toggle(brand.slug)} />
                <span>{brand.name}</span>
              </label>
            </li>
          ))}
          {visible.length === 0 ? <li className="brand-multi-empty">No brands match</li> : null}
        </ul>
        {selected.length ? <button type="button" className="brand-multi-clear" onClick={() => onChange([])}>Clear brands</button> : null}
      </div>
    </details>
  );
}