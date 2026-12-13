"use client";

import { useEffect, useRef } from "react";
import { useCart } from "@/components/cart-context";

/** Empties the cart once an order is paid. Waits for the saved cart to load first, or it would be put back. */
export function ClearCartOnSuccess() {
  const { clear, ready, count } = useCart();
  const cleared = useRef(false);
  useEffect(() => {
    if (!ready || cleared.current) return;
    cleared.current = true;
    if (count > 0) clear();
  }, [ready, count, clear]);
  return null;
}
