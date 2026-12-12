import Link from "next/link";
import { InfoPage } from "@/components/info-page";

export const metadata = {
  title: "About Street",
  description: "Street brings independent streetwear brands together in one store, shipped from the brands to you.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <InfoPage eyebrow="About" title="Independent streetwear, all in one place.">
      <p>Great streetwear is made by small brands, and it is scattered across hundreds of separate shops. Street puts it in one place, so you can browse, compare and check out once.</p>
      <p>When you order, Street buys the item from the brand and the brand ships it to you. Prices include our margin, and shipping is the brand&rsquo;s own rate. You see the full total before you pay.</p>
      <p>Every order is backed by <Link href="/returns">our returns and cancellation policy</Link>, and a real person answers at the other end of <Link href="/contact">Contact</Link>.</p>
      <p>Run a streetwear brand? <Link href="/brands/apply">Tell us about it.</Link></p>
      <Link className="info-cta" href="/catalog">Shop now</Link>
    </InfoPage>
  );
}
