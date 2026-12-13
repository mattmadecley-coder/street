import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Get your label on Street",
  description: "Apply to have your streetwear label sold on Street. Shoppers check out once, and Street places each order with you.",
  alternates: { canonical: "/brands/apply" },
};

export default function BrandApplyLayout({ children }: { children: ReactNode }) {
  return children;
}
