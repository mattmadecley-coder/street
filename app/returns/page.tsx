import { LegalPage, LegalSection, LegalList } from "@/components/legal-page";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { supportAddress } from "@/lib/store-info";

export const metadata = {
  title: "Shipping & returns",
  description: "How shipping works, what duties may apply, how to cancel, and how to return an item within 30 days.",
  alternates: { canonical: "/returns" },
};

const toc = [
  { id: "shipping", title: "Shipping" },
  { id: "duties", title: "Duties and taxes outside the U.S." },
  { id: "tracking", title: "Tracking your order" },
  { id: "preorders", title: "Pre-orders and made-to-order" },
  { id: "cancel", title: "Cancel an order" },
  { id: "returns", title: "Returns" },
  { id: "problems", title: "Damaged, wrong or missing" },
  { id: "mistakes", title: "If a price or listing is wrong" },
];

export default async function ReturnsPage() {
  const settings = await getCommerceSettings();
  const email = supportAddress(settings);
  const days = settings.returnDays;
  return (
    <LegalPage
      title="Shipping & returns"
      other={{ href: "/terms", label: "Terms of Service" }}
      toc={toc}
      intro={<>Street buys each item from the brand for you, and the brand ships it to you. Here is what to expect.</>}
    >
      <LegalSection id="shipping" title="Shipping">
        <LegalList items={[
          "We ship worldwide where the brand allows it. If a brand does not ship to your country, checkout tells you before you pay.",
          "Shipping is charged at the brand’s own rate. You see the exact amount before you pay.",
          "Checkout may also show an estimated payment-processing fee as a separate line. You see it before you pay.",
          "Each brand ships its own items, so an order with items from two brands arrives in two packages, each with its own shipping charge.",
          "Delivery times are estimates. The product page shows how long the brand usually takes.",
        ]} />
      </LegalSection>

      <LegalSection id="duties" title="Duties and taxes outside the U.S.">
        <p>For orders sent outside the United States, import duties, customs fees and local taxes are not in your price. You pay them to the carrier or customs when the package arrives. They depend on your country and the value of the order, and we cannot predict or lower them. Checkout reminds you before you pay.</p>
      </LegalSection>

      <LegalSection id="tracking" title="Tracking your order">
        <p>We email you when your order is confirmed and again when it ships, with the tracking number. You can also check any time from your order link in the confirmation email, or by <a href="/account">signing in</a> with the email you used. You do not need an account.</p>
      </LegalSection>

      <LegalSection id="preorders" title="Pre-orders and made-to-order">
        <p>Some items are pre-orders or are made after you order. The product page shows the brand&rsquo;s expected wait before you buy. You can cancel any time before the item ships and you get a full refund.</p>
      </LegalSection>

      <LegalSection id="cancel" title="Cancel an order">
        <p>Open your order and choose <strong>Cancel order</strong>.</p>
        <LegalList items={[
          "If we have not bought the item from the brand yet, it is cancelled and refunded right away.",
          "If we have, we ask the brand to cancel and email you what happens. If the item has not shipped, you will not be charged for it.",
          "Once an item has shipped it cannot be cancelled, but you can return it (below).",
        ]} />
        <p>Refunds go back to the card or wallet you paid with. Your bank can take a few days to show it.</p>
      </LegalSection>

      <LegalSection id="returns" title="Returns">
        <LegalList items={[
          <>You have <strong>{days} days</strong> after delivery to ask for a return.</>,
          "Items must be unused, unworn and in their original condition, with any tags still on.",
          "You pay the cost of shipping the return.",
          "When we receive the item and check it, you get a refund of the item price to your original payment method.",
        ]} />
        <p>To start, open your order and choose <strong>Return items</strong>, or email <a href={`mailto:${email}`}>{email}</a> with your order number. We reply with where to send it. Please do not send anything back before we reply.</p>
      </LegalSection>

      <LegalSection id="problems" title="Damaged, wrong or missing">
        <p>If your item arrives damaged or defective, is not what you ordered, or has not arrived long after the estimate, email <a href={`mailto:${email}`}>{email}</a> with your order number (and a photo if it is damaged). We will make it right.</p>
      </LegalSection>

      <LegalSection id="mistakes" title="If a price or listing is wrong">
        <p>Prices and stock come from the brands and can change. If an item is out of stock, cannot be shipped to you, or was listed at a wrong price, we may cancel it before it ships. You get a full refund of what you paid for it, including its shipping.</p>
      </LegalSection>
    </LegalPage>
  );
}
