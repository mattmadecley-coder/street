"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useShopParams } from "@/components/use-shop-params";
import { CONSENT_EVENT } from "@/lib/consent";
import { trackingDisabled, trackStreetEvent } from "@/components/analytics-tracker";

const FILTER_KEYS = ["brand", "group", "category", "type", "detail", "color", "size", "availability", "min", "max", "sale"] as const;

function catalogResultsCount() {
  const label = document.querySelector<HTMLElement>(".catalog-top .results")?.textContent ?? "";
  const match = label.match(/([\d,]+)\s+(?:items?|pieces)/i);
  if (!match) return undefined;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

export function CatalogAnalytics() {
  const pathname = usePathname();
  const searchParams = useShopParams();
  const trackedContext = useRef("");
  const [enabled, setEnabled] = useState(false);

  // Wait for the region check or opt-in before marking visible products as seen.
  useEffect(() => {
    const refresh = () => setEnabled(!trackingDisabled());
    window.addEventListener(CONSENT_EVENT, refresh);
    refresh();
    return () => window.removeEventListener(CONSENT_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (!enabled || (pathname !== "/catalog" && !pathname.startsWith("/shop/"))) return;
    const serialized = searchParams.toString();
    if (trackedContext.current === serialized) return;
    trackedContext.current = serialized;

    const activeFilters = Object.fromEntries(
      FILTER_KEYS.flatMap((key) => {
        const value = searchParams.get(key);
        return value ? [[key, value]] : [];
      }),
    );
    const query = searchParams.get("q")?.trim();
    const sort = searchParams.get("sort");
    const group = searchParams.get("group") || undefined;
    const category = searchParams.get("category") || undefined;
    const type = searchParams.get("type") || undefined;
    const detail = searchParams.get("detail") || undefined;

    if (query) {
      void trackStreetEvent("search", { query, resultsCount: catalogResultsCount(), sourceComponent: "catalog" });
    } else if (group || category || type || detail) {
      void trackStreetEvent("category_view", {
        streetGroup: group,
        streetCategory: category,
        sourceComponent: "catalog",
        metadata: { type: type ?? null, detail: detail ?? null },
      });
    }
    if (Object.keys(activeFilters).length) {
      void trackStreetEvent("filter_applied", { metadata: activeFilters, sourceComponent: "catalog_filters" });
    }
    if (sort) void trackStreetEvent("sort_changed", { metadata: { sort }, sourceComponent: "catalog_sort" });
  }, [pathname, searchParams, enabled]);

  useEffect(() => {
    if (pathname !== "/catalog" && !pathname.startsWith("/shop/") && !pathname.startsWith("/brands/")) return;
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const seen = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
        const element = entry.target as HTMLElement;
        const productId = element.dataset.productId;
        if (!productId || seen.has(productId)) continue;
        seen.add(productId);
        void trackStreetEvent("product_impression", {
          productId,
          brandSlug: element.dataset.brandSlug,
          sourceComponent: element.dataset.sourceComponent || "product_grid",
          position: element.dataset.position ? Number(element.dataset.position) : undefined,
          query: searchParams.get("q") || undefined,
          metadata: {
            productSlug: element.dataset.productSlug,
            productTitle: element.dataset.productTitle,
          },
        });
        observer.unobserve(element);
      }
    }, { threshold: [0.5] });

    const products = document.querySelectorAll<HTMLElement>("[data-product-impression]");
    products.forEach((product) => observer.observe(product));
    // Cards added later by "Show more" are counted too.
    const additions = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (node.matches("[data-product-impression]")) observer.observe(node);
          node.querySelectorAll<HTMLElement>("[data-product-impression]").forEach((card) => observer.observe(card));
        });
      }
    });
    additions.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); additions.disconnect(); };
  }, [pathname, searchParams, enabled]);

  return null;
}
