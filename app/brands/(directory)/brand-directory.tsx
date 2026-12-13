"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { CatalogImage } from "@/components/catalog-image";
import styles from "./brands.module.css";

export type DirectoryBrand = { slug: string; name: string; logoUrl: string | null; logoInvert: boolean; productCount: number };

const letterOf = (name: string) => {
  const first = name.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : "#";
};

export function BrandDirectory({ brands }: { brands: DirectoryBrand[] }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const shown = brands
      .filter((brand) => !needle || brand.name.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    const byLetter = new Map<string, DirectoryBrand[]>();
    for (const brand of shown) {
      const letter = letterOf(brand.name);
      byLetter.set(letter, [...(byLetter.get(letter) ?? []), brand]);
    }
    return [...byLetter.entries()].sort(([a], [b]) => (a === "#" ? 1 : b === "#" ? -1 : a.localeCompare(b)));
  }, [brands, needle]);

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.search}>
          <span className={styles.srOnly}>Search brands</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search brands" autoComplete="off" enterKeyHint="search" />
        </label>
        {!needle && groups.length > 1 ? (
          <nav className={styles.letters} aria-label="Jump to letter">
            {groups.map(([letter]) => <a key={letter} href={`#brands-${letter === "#" ? "other" : letter}`}>{letter}</a>)}
          </nav>
        ) : null}
      </div>

      {groups.length ? groups.map(([letter, list]) => (
        <section key={letter} id={`brands-${letter === "#" ? "other" : letter}`} className={styles.group} aria-label={`Brands starting with ${letter}`}>
          <h2 className={styles.letter}>{letter}</h2>
          <div className={styles.directory}>
            {list.map((brand) => (
              <Link href={`/brands/${brand.slug}`} className={styles.card} key={brand.slug}>
                <span className={styles.logoArea}>
                  {brand.logoUrl ? <CatalogImage src={brand.logoUrl} widthHint={320} fallback={<span className={styles.logoText}>{brand.name}</span>} alt="" width={320} height={110} sizes="(max-width: 700px) 40vw, 220px" style={brand.logoInvert ? { filter: "invert(1)" } : undefined} /> : <span className={styles.logoText}>{brand.name}</span>}
                </span>
                <span className={styles.name}>{brand.name}</span>
                <span className={styles.count}>{brand.productCount.toLocaleString()} {brand.productCount === 1 ? "item" : "items"}</span>
              </Link>
            ))}
          </div>
        </section>
      )) : <div className="empty"><p>No brands match &ldquo;{query.trim()}&rdquo;.</p><button type="button" className="link-small" onClick={() => setQuery("")}>Clear search</button></div>}
    </>
  );
}
