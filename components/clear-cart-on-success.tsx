"use client";

import { useEffect } from "react";
import { useCart } from "@/components/cart-context";

/** Empties the bag once Stripe has sent the shopper back after a completed payment. */
export function ClearCartOnSuccess() {
  const { clear } = useCart();
  useEffect(() => { clear(); }, [clear]);
  return null;
}
