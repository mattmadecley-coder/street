import Link from "next/link";
import { InfoPage, Question } from "@/components/info-page";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { supportAddress } from "@/lib/store-info";

export const metadata = {
  title: "Help",
  description: "Answers about ordering, shipping, duties, returns, sizing and your account at Street.",
  alternates: { canonical: "/help" },
};

export default async function HelpPage() {
  const settings = await getCommerceSettings();
  const email = supportAddress(settings);
  const days = settings.returnDays;
  return (
    <InfoPage eyebrow="Help" title="How can we help?" intro="Quick answers. Still stuck? Email us and we will reply.">
      <section>
        <h2>Ordering</h2>
        <Question question="Who am I buying from?">
          <p>From Street. We buy the item from the brand for you, and the brand ships it straight to you. Your receipt and emails come from Street.</p>
        </Question>
        <Question question="Do I need an account?">
          <p>No. You can check out as a guest. After you order, you can sign in with just your email and a code we send you, to see all your orders in one place. There is no password.</p>
        </Question>
        <Question question="What payment methods do you take?">
          <p>Major cards and wallets such as Apple Pay and Google Pay, where your device supports them. Payment is handled securely by Stripe.</p>
        </Question>
        <Question question="The item I want has no sizes. Can I still order it?">
          <p>Yes. Add a note on the product page or at checkout, for example the size or color you want, and we pass it to the brand.</p>
        </Question>
        <Question question="Can I change my order?">
          <p>You can cancel it from your order page. To change a size or color, cancel and order again, or email us right away and we will try.</p>
        </Question>
      </section>

      <section>
        <h2>Shipping</h2>
        <Question question="Where do you ship?">
          <p>Worldwide, where the brand allows it. If a brand does not ship to your country, checkout tells you before you pay.</p>
        </Question>
        <Question question="How much is shipping?">
          <p>It is the brand&rsquo;s own shipping rate, shown at checkout before you pay. An order with items from two brands ships in two packages, each with its own shipping charge.</p>
        </Question>
        <Question question="How long will it take?">
          <p>Each product page shows how long that brand usually takes. Pre-orders and made-to-order items take longer, and the page says how long. These are estimates, not promises.</p>
        </Question>
        <Question question="Will I pay duties or import taxes?">
          <p>For orders sent outside the United States, import duties and local taxes are not in your price. You pay them to the carrier or customs when the package arrives. Checkout reminds you before you pay.</p>
        </Question>
        <Question question="How do I track my order?">
          <p>We email you a confirmation with your order number, then send tracking updates as each package ships. You can <Link href="/track-order">track an order</Link> with only that order number, or <Link href="/account">sign in</Link> to see all your orders.</p>
        </Question>
      </section>

      <section>
        <h2>Returns and cancellations</h2>
        <Question question="Can I cancel?">
          <p>Yes. Open your order and choose Cancel order. If we have not bought the item from the brand yet, you are refunded straight away. Pre-orders can be cancelled any time before they ship.</p>
        </Question>
        <Question question="What is the return policy?">
          <p>You have {days} days after delivery to return unused items in their original condition. You pay for return shipping, and we refund the item price. See <Link href="/returns">Shipping &amp; returns</Link> for the steps.</p>
        </Question>
        <Question question="When will I get my refund?">
          <p>We send it to your original payment method as soon as we approve it. Your bank can take a few days to show it.</p>
        </Question>
        <Question question="My item is damaged or wrong.">
          <p>We are sorry. Email <a href={`mailto:${email}`}>{email}</a> with your order number and a photo, and we will make it right.</p>
        </Question>
      </section>

      <section>
        <h2>Sizing</h2>
        <Question question="How do I pick a size?">
          <p>Sizes are the brand&rsquo;s own, and fit varies a lot between brands. Check our <Link href="/size-guide">size guide</Link> for how to measure. If a product page has a size chart from the brand, trust that over ours.</p>
        </Question>
      </section>

      <section>
        <h2>Still need help?</h2>
        <p>Email <a href={`mailto:${email}`}>{email}</a> or use the <Link href="/contact">contact page</Link>. Please include your order number if you have one. We respond within 1 to 2 hours.</p>
      </section>
    </InfoPage>
  );
}
