import type { Metadata } from "next";
import { Footer, Header } from "@/components/storefront";
import { CheckoutClient } from "@/components/checkout/checkout-client";
import { currentCustomer } from "@/lib/customer-session";
import { stripeMode, stripePublishableKey } from "@/lib/stripe-api";
import "./checkout.css";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function CheckoutPage() {
  const customer = await currentCustomer();
  // Only hand the browser a key when the secret and publishable keys agree (both test or both live).
  const publishableKey = stripeMode() ? stripePublishableKey() : null;
  return (
    <main className="co-page">
      <Header />
      <div className="co-shell">
        <CheckoutClient publishableKey={publishableKey} initialEmail={customer?.email ?? ""} />
      </div>
      <Footer />
    </main>
  );
}
