"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { shopCategories } from "@/lib/shop-categories";

export function useShopParams() {
  const pathname = usePathname();
  const query = useSearchParams();
  return useMemo(() => {
    const landing = shopCategories.find(entry => "/shop/" + entry.slug === pathname);
    return landing ? new URLSearchParams({ group: landing.group, category: landing.category }) : query;
  }, [pathname, query]);
}
