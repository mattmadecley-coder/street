import type { Metadata } from "next";
import { Footer, Header } from "@/components/storefront";
import { CartView } from "@/components/cart/cart-view";
import "./cart.css";

export const metadata: Metadata = { title: "Your cart", description: "Review your cart and check out on Street.", alternates: { canonical: "/cart" }, robots: { index: false, follow: true } };

export default function CartPage() {
  return (
    <main>
      <Header />
      <div className="ct-shell">
        <CartView />
      </div>
      <Footer />
    </main>
  );
}
