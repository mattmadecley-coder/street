import Link from "next/link";
import { activeFilterChips, catalogHref, type CatalogParams } from "@/lib/catalog-params";
import { STREET_TAXONOMY } from "@/lib/street-taxonomy";

/** The filters that are on, each one removable with a single tap. */
export function CatalogChips({ params, brandNames }: { params: CatalogParams; brandNames: Record<string, string> }) {
  const chips = activeFilterChips(params, (slug) => brandNames[slug]);
  if (!chips.length) return null;
  return (
    <div className="filter-chips" aria-label="Active filters">
      {chips.map((chip) => (
        <Link key={chip.key} href={chip.href} className="filter-chip" scroll={false} aria-label={`Remove filter: ${chip.label}`}>
          <span>{chip.label}</span>
          <span aria-hidden="true" className="filter-chip-x">×</span>
        </Link>
      ))}
      {chips.length > 1 ? <Link href={catalogHref({ sort: params.sort })} className="filter-chip-clear" scroll={false}>Clear all</Link> : null}
    </div>
  );
}

/** Shown when nothing matches: say why, and give the shopper somewhere to go next. */
export function CatalogNoResults({ params, filtered }: { params: CatalogParams; filtered: boolean }) {
  // Only the groups a shopper would think of first; the rest are reachable from the menu.
  const groups = ["Apparel", "Footwear", "Accessories", "Bags", "Jewelry"].filter((group) => group in STREET_TAXONOMY);
  return (
    <div className="empty no-results">
      <h2>{params.q ? <>No results for &ldquo;{params.q}&rdquo;</> : "Nothing matches those filters"}</h2>
      <p>{params.q ? "Check the spelling, or try a shorter or more general word." : "Try removing a filter or two."}</p>
      <div className="no-results-actions">
        {filtered ? <Link className="no-results-button" href={catalogHref({ sort: params.sort })}>Clear all filters</Link> : null}
        <Link className="no-results-button" href="/catalog?sort=newest">See what&rsquo;s new</Link>
      </div>
      {groups.length ? (
        <p className="no-results-browse">
          Or browse: {groups.map((group, index) => (
            <span key={group}>{index ? " · " : ""}<Link className="link-small" href={`/catalog?group=${encodeURIComponent(group)}`}>{group}</Link></span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
