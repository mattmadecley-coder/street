import Link from "next/link";
import { ClearCartOnSuccess } from "@/components/clear-cart-on-success";

export const metadata = { title: "Order received", robots: { index: false } };

export default function CheckoutSuccessPage() {
  return (
    <main className="shell" style={{ padding: "64px 0", maxWidth: 560 }}>
      <ClearCartOnSuccess />
      <h1>Thanks — your order is in.</h1>
      <p>We&apos;re placing it with the brand now. You&apos;ll get an email with tracking once it ships. Pre-order and made-to-order items ship after the brand&apos;s production run.</p>
      <p><Link href="/catalog">Keep shopping →</Link></p>
    </main>
  );
}
