import type { Metadata } from "next";

// Saved items live in the shopper's own browser, so there is nothing here for search engines.
export const metadata: Metadata = {
  title: "Saved items",
  description: "The items you saved on Street.",
  alternates: { canonical: "/saved" },
  robots: { index: false, follow: true },
};

export default function SavedLayout({ children }: { children: React.ReactNode }) {
  return children;
}