"use client";

import { useEffect } from "react";
import { useCart } from "@/components/cart-context";

/** Empties the cart once an order is paid. Waits for the saved cart to load first, or it would be put back. */
export function ClearCartOnSuccess() {
  const { clear, ready, count } = useCart();
  useEffect(() => {
    if (ready && count > 0) clear();
  }, [ready, count, clear]);
  return null;
}
