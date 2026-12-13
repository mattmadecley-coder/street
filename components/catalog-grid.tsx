"use client";

import Link from "next/link";
import { useState, type MouseEvent, type ReactNode } from "react";
import { loadMoreProducts } from "@/lib/catalog-load-more";
import { catalogHref, type CatalogParams } from "@/lib/catalog-params";

/**
 * The product grid with a "Show more" button. The first products come from the
 * server; the button adds the next page in place. Without JavaScript it is a
 * normal link to the next page, so nothing is lost.
 */
export function CatalogGrid({
  params,
  currentPage,
  total,
  pageSize,
  initialCount,
  children,
}: {
  params: CatalogParams;
  currentPage: number;
  total: number;
  pageSize: number;
  initialCount: number;
  children: ReactNode;
}) {
  const [extra, setExtra] = useState<ReactNode[]>([]);
  const [nextPage, setNextPage] = useState(currentPage + 1);
  const [hasMore, setHasMore] = useState(currentPage * pageSize < total);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const offset = (currentPage - 1) * pageSize;
  const shown = offset + initialCount + extra.length;

  async function showMore(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const result = await loadMoreProducts(params as Record<string, string>, nextPage);
      setExtra((current) => [...current, ...result.cards]);
      setNextPage((page) => page + 1);
      setHasMore(result.hasMore);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="grid">{children}{extra}</div>
      {total > pageSize ? <div className="load-more">
        <p className="load-more-count">Showing {shown.toLocaleString()} of {total.toLocaleString()}</p>
        {hasMore ? (
          <a className="load-more-button" href={catalogHref(params, nextPage)} onClick={showMore} aria-busy={pending}>
            {pending ? "Loading…" : "Show more"}
          </a>
        ) : null}
        {failed ? <p className="load-more-error" role="alert">That did not load. Please try again.</p> : null}
        {currentPage > 1 ? <Link className="link-small" href={catalogHref(params, currentPage - 1)}>← Previous page</Link> : null}
      </div> : null}
    </>
  );
}
