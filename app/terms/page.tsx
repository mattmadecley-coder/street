import { LegalPage, LegalSection, LegalList } from "@/components/legal-page";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { supportAddress } from "@/lib/store-info";

export const metadata = {
  title: "Terms of Service",
  description: "The terms for buying from Street: orders, prices, shipping, returns and using the site.",
};

const toc = [
  { id: "agreement", title: "Agreement to these terms" },
  { id: "who", title: "Who we are" },
  { id: "orders", title: "Orders and prices" },
  { id: "payment", title: "Payment" },
  { id: "shipping", title: "Shipping, duties and taxes" },
  { id: "cancel", title: "Cancellations, returns and refunds" },
  { id: "preorders", title: "Pre-orders and made-to-order items" },
  { id: "info", title: "Product information" },
  { id: "account", title: "Your account" },
  { id: "use", title: "Acceptable use" },
  { id: "ip", title: "Intellectual property" },
  { id: "brands", title: "Brands: listings and removal" },
  { id: "disputes", title: "Payment disputes" },
  { id: "disclaimers", title: "Disclaimers" },
  { id: "liability", title: "Limitation of liability" },
  { id: "law", title: "Governing law and disputes" },
  { id: "changes", title: "Changes to these terms" },
  { id: "contact", title: "Contact" },
];

export default async function TermsPage() {
  const settings = await getCommerceSettings();
  const email = supportAddress(settings);
  const days = settings.returnDays;
  return (
    <LegalPage
      title="Terms of Service"
      other={{ href: "/privacy", label: "Privacy Policy" }}
      toc={toc}
      intro={<>These Terms of Service (&ldquo;Terms&rdquo;) apply when you use streetdotcom.com (the &ldquo;Site&rdquo;) or buy from it. The Site is run by Street (&ldquo;Street&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;). Please read them.</>}
    >
      <LegalSection id="agreement" title="Agreement to these terms">
        <p>By using the Site or placing an order you agree to these Terms and to our <a href="/privacy">Privacy Policy</a> and <a href="/returns">Shipping &amp; returns</a> page. If you do not agree, do not use the Site. You must be old enough to form a binding contract where you live, or order with a parent or guardian&rsquo;s permission.</p>
      </LegalSection>

      <LegalSection id="who" title="Who we are">
        <p>Street sells streetwear from independent brands. When you order, you buy from Street. We then buy the item from the brand, and the brand ships it to you. Street is independent. We are not owned by, sponsored by or endorsed by the brands we sell unless a page says so. Brand names and logos belong to their owners and are shown only to tell you what you are buying.</p>
      </LegalSection>

      <LegalSection id="orders" title="Orders and prices">
        <p>Prices are in U.S. dollars and are shown on each product, in your cart and at checkout. Your order is not accepted until we send you an order confirmation email. Before then you can still change your mind.</p>
        <p>Product details, prices and stock come from the brands and can change or contain mistakes. If something is wrong, out of stock, or cannot be shipped to you, we may cancel your order, or the affected items, before it ships. If we do, you get a full refund of what you paid for those items, including their shipping. We may also refuse or cancel any order we reasonably suspect is fraudulent or placed in error.</p>
        <p>Limits can apply, for example a maximum quantity per item.</p>
      </LegalSection>

      <LegalSection id="payment" title="Payment">
        <p>Payments are handled by Stripe. Your card or wallet details go to Stripe, not to us, and we never see or store your full card number. You confirm you are allowed to use the payment method you enter. Your payment is taken when you place the order.</p>
        <p>Checkout may show an estimated payment-processing fee. It is calculated from the payment-processing rates that apply to the destination and payment method, is included in the total before you pay, and is shown as its own line.</p>
      </LegalSection>

      <LegalSection id="shipping" title="Shipping, duties and taxes">
        <p>We ship worldwide where the brand allows it. If a brand does not ship to your country, checkout tells you before you pay. Shipping is charged at the brand&rsquo;s own rate and shown before you pay. Items from different brands ship separately, so you may get more than one package and more than one shipping charge.</p>
        <p>Delivery times are estimates, not promises. For orders sent outside the United States, import duties, customs fees and taxes are not included in your price. You pay them to the carrier or customs when the package arrives, and they depend on your country. We cannot predict or reduce them.</p>
        <p>Sales tax is added where we are required to collect it. Details are on the <a href="/returns">Shipping &amp; returns</a> page.</p>
        <p>We do not ship to places where the law forbids it, and you may not use the Site if you are on a U.S. government list of restricted parties.</p>
      </LegalSection>

      <LegalSection id="cancel" title="Cancellations, returns and refunds">
        <p>You can cancel an order from your order page. If we have not yet bought the item from the brand, it is cancelled and refunded straight away. If we have, we ask the brand to cancel. Details are on the <a href="/returns">Shipping &amp; returns</a> page.</p>
        <p>You can return unused items within {days} days of delivery for a refund of the item price to your original payment method. You pay the cost of shipping the return. Items must be unused, unworn and in their original condition. We may refuse a return that is not.</p>
        <p>If something arrives damaged, defective or not what you ordered, contact us and we will make it right.</p>
        <p>Nothing in these Terms limits any legal right you have as a consumer where you live that cannot be waived.</p>
      </LegalSection>

      <LegalSection id="preorders" title="Pre-orders and made-to-order items">
        <p>Some items are pre-orders or are made after you order. They are marked on the product page with the time the brand expects to take. You pay when you order. You can cancel a pre-order any time before it ships and get a full refund. Ship times are the brand&rsquo;s estimate and can slip.</p>
      </LegalSection>

      <LegalSection id="info" title="Product information">
        <p>We try to show products accurately, but photos, colors, sizes and descriptions come from the brands and may differ slightly from what you receive. Product categories and search results may be produced with automated tools and can contain errors.</p>
      </LegalSection>

      <LegalSection id="account" title="Your account">
        <p>You can order as a guest or sign in with your email. There is no password: we email you a one-time code. Keep your email account secure. You are responsible for what happens under your account, and you must give us accurate details so we can deliver your order.</p>
      </LegalSection>

      <LegalSection id="use" title="Acceptable use">
        <p>You agree not to:</p>
        <LegalList items={[
          "Use the Site in violation of any law or regulation.",
          "Scrape, crawl, copy or harvest the Site or its data at scale, or build a competing database from it, without our written permission.",
          "Use bots or automated means to place orders, inflate views, or manipulate prices, stock or rankings.",
          "Interfere with or disrupt the Site, its servers or networks, or attempt to gain unauthorized access.",
          "Probe, scan or test the vulnerability of the Site, or bypass security or access controls.",
          "Buy with a payment method that is not yours, or give false information.",
          "Impersonate any person or brand, or misrepresent your affiliation with one.",
          "Buy items to resell or export them in breach of the law or the brand's rules.",
        ]} />
      </LegalSection>

      <LegalSection id="ip" title="Intellectual property">
        <p>The Site&rsquo;s design, code, layout and the Street name and marks belong to Street or its licensors. Product names, images, descriptions, trademarks and logos belong to their brands and owners. Nothing in these Terms gives you any right in them.</p>
        <p>You may use the Site for personal, non-commercial purposes. Feedback you send us may be used by us without restriction or payment.</p>
        <p><strong>Copyright complaints.</strong> If you believe content on the Site infringes your copyright, email <a href="mailto:terms@streetdotcom.com">terms@streetdotcom.com</a> with: your contact information; a description of the work; the URL of the material; a statement that you have a good-faith belief the use is unauthorized; and a statement, under penalty of perjury, that your notice is accurate and that you are the owner or authorized to act for the owner. We will review it and may remove material promptly, and may end access for repeat infringers.</p>
      </LegalSection>

      <LegalSection id="brands" title="Brands: listings and removal">
        <p>If you run or represent a brand we list, you can ask us at any time to correct your information, remove your products, or stop contacting you. Email <a href="mailto:terms@streetdotcom.com">terms@streetdotcom.com</a> from an address connected to the brand or with other reasonable proof of authority, and we will act on verified requests promptly.</p>
      </LegalSection>

      <LegalSection id="disputes" title="Payment disputes">
        <p>If there is a problem with an order, please contact us first at <a href={`mailto:${email}`}>{email}</a>. We can usually fix it faster than your bank can. If you start a dispute with your bank or card company, we will give them the order records, including your name, address, delivery details and our emails with you.</p>
      </LegalSection>

      <LegalSection id="disclaimers" title="Disclaimers">
        <p>EXCEPT AS THESE TERMS OR THE LAW REQUIRE, THE SITE IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo;, WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NON-INFRINGEMENT. WE DO NOT PROMISE THAT THE SITE WILL BE UNINTERRUPTED OR ERROR-FREE, OR THAT PRODUCT INFORMATION IS COMPLETE OR CURRENT.</p>
      </LegalSection>

      <LegalSection id="liability" title="Limitation of liability">
        <p>TO THE FULLEST EXTENT PERMITTED BY LAW, STREET AND ITS OWNERS, OFFICERS, EMPLOYEES AND SERVICE PROVIDERS WILL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, REVENUE, DATA OR GOODWILL, ARISING FROM YOUR USE OF THE SITE OR ANY ORDER. OUR TOTAL LIABILITY FOR ANY CLAIM WILL NOT EXCEED THE AMOUNT YOU PAID FOR THE ORDER THE CLAIM IS ABOUT. This does not limit liability that cannot be limited by law, and some places do not allow some of these limits, so some may not apply to you.</p>
      </LegalSection>

      <LegalSection id="law" title="Governing law and disputes">
        <p>These Terms are governed by the laws of the United States and the State of Delaware, without regard to conflict-of-law rules. A dispute that cannot be settled informally will be brought in the state or federal courts located in Delaware, and you consent to their jurisdiction, unless the law where you live gives you the right to go to court at home. Before filing a claim, please contact us and try to settle it informally for at least 30 days.</p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to these terms">
        <p>We may update these Terms. The &ldquo;Last updated&rdquo; date at the top shows the latest version. Orders you have already placed stay under the Terms in force when you placed them. If any part is found unenforceable, the rest stays in effect. These Terms, the Privacy Policy and the Shipping &amp; returns page are the whole agreement between you and Street about the Site.</p>
      </LegalSection>

      <LegalSection id="contact" title="Contact">
        <p>Orders and anything else: <a href={`mailto:${email}`}>{email}</a>. Copyright notices and brand requests: <a href="mailto:terms@streetdotcom.com">terms@streetdotcom.com</a>. Privacy: <a href="mailto:privacy@streetdotcom.com">privacy@streetdotcom.com</a>.</p>
      </LegalSection>
    </LegalPage>
  );
}
