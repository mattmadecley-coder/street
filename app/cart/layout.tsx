import type { Metadata } from "next";
import type { ReactNode } from "react";

// The cart is a private, per-browser list: give the tab a real title and keep it out of search results.
export const metadata: Metadata = { title: "Your cart", robots: { index: false, follow: false } };

export default function CartLayout({ children }: { children: ReactNode }) {
  return children;
}
