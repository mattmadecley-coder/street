import { LegalPage, LegalSection, LegalList } from "@/components/legal-page";
import { cleanMetaPixelId, cleanTikTokPixelId } from "@/lib/ad-pixels";

export const metadata = {
  title: "Privacy Policy",
  description: "What Street collects when you browse and order, how we use it, who we share it with, and your choices.",
};

const toc = [
  { id: "overview", title: "Overview" },
  { id: "collect", title: "Information we collect" },
  { id: "cookies", title: "Cookies and local storage" },
  { id: "use", title: "How we use information" },
  { id: "sharing", title: "Who we share it with" },
  { id: "brands", title: "Information about brands" },
  { id: "retention", title: "Retention" },
  { id: "choices", title: "Your choices and rights" },
  { id: "security", title: "Security" },
  { id: "children", title: "Children" },
  { id: "transfers", title: "International visitors" },
  { id: "changes", title: "Changes to this policy" },
  { id: "contact", title: "Contact" },
];

export default function PrivacyPage() {
  // The pixel wording only appears once a pixel is actually switched on.
  const pixels = [cleanMetaPixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID) ? "Meta" : null, cleanTikTokPixelId(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID) ? "TikTok" : null].filter(Boolean).join(" and ");
  return (
    <LegalPage
      title="Privacy Policy"
      other={{ href: "/terms", label: "Terms of Service" }}
      toc={toc}
      intro={<>This Privacy Policy explains what information Street (&ldquo;Street&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) collects when you browse or order on streetdotcom.com and related services, how we use it, and the choices you have. Street sells streetwear from independent brands, so to deliver an order we need your contact and delivery details.</>}
    >
      <LegalSection id="overview" title="Overview">
        <p>You can browse, search, save items and fill a cart without giving us your name or email. When you order, we collect what we need to take payment and deliver. You can order as a guest or sign in with an emailed code. We collect limited usage data to run and improve the site. We do not sell your personal information.</p>
      </LegalSection>

      <LegalSection id="collect" title="Information we collect">
        <p><strong>Orders.</strong> Your name, email, delivery address, phone number (if you give one), the items you order, any note you add, and the order total. If you sign in, we also keep your email and which orders belong to it.</p>
        <p><strong>Payments.</strong> Payments are processed by Stripe. Your card or wallet details go straight to Stripe. We never see or store your full card number. We keep a reference to the payment and its outcome, and Stripe may share limited details with us, such as the card brand and last four digits.</p>
        <p><strong>Sign-in codes.</strong> When you ask to sign in, we email a one-time code. We store a scrambled (hashed) version of it for a short time to check it.</p>
        <p><strong>Usage data (automatic).</strong> When you visit, we record events such as page views, search terms, filters used, products viewed, items saved, added to the cart or bought, and the start of checkout. Each event is linked to a randomly generated visitor ID and session ID stored in your browser, plus the page, the referring site, campaign (UTM) parameters, and basic device and browser information.</p>
        <p><strong>Server and security logs.</strong> Our hosting and network providers process technical data such as IP address, user agent and request details to deliver the site, prevent fraud and abuse, and keep it secure.</p>
        <p><strong>Analytics.</strong> We use Google Analytics 4 to measure traffic and usage. Google may collect information through cookies and similar technologies as described in Google&rsquo;s own privacy policy.</p>
        <p><strong>Messages and applications.</strong> If you email us, use the contact form or submit the brand application form, we collect what you provide, which may include your name, email, order number, brand name, role, website and notes.</p>
        <p><strong>Email list.</strong> If you sign up for emails, we keep your email address and when you signed up. Each email has an unsubscribe link.</p>
        <p><strong>Text messages.</strong> If you add your phone number to get texts, we keep the number, when you added it, and a record of what we told you at that moment (the sign-up wording, the page, and your IP address and browser) as proof of your consent. Texts are marketing messages such as new drops and cart reminders. Message frequency varies, and message and data rates may apply. Consent is not a condition of any purchase. Reply STOP to cancel or HELP for help. We do not share phone numbers for anyone else&rsquo;s marketing.</p>
      </LegalSection>

      <LegalSection id="cookies" title="Cookies and local storage">
        <p>Street uses first-party cookies and browser storage for the following purposes:</p>
        <LegalList items={[
          <>Visitor and session identifiers (<code>street_visitor_id</code>, <code>street_session_id</code>) to count visits and recognize returning browsers. The visitor cookie lasts up to one year.</>,
          <>Attribution (<code>street_attribution</code>) to remember which site or campaign referred you.</>,
          <>A sign-in cookie (<code>street_customer</code>) if you sign in to see your orders. It lasts up to 30 days or until you sign out.</>,
          <>Local storage entries for your cart and saved items, and for the identifiers above, so they persist between visits on your device.</>,
          <>A session cookie used only by Street&rsquo;s administrators to sign in to the admin dashboard.</>,
          <>Cookies set by Google Analytics for traffic measurement, and cookies set by Stripe on the checkout to help prevent fraud and take payment.</>,
        ]} />
        <p>{pixels ? `With your permission where the law asks for it, we use the ${pixels} advertising pixel to measure our ads and show Street to people who may like it. It sees which pages you view, what you add to your cart and what you buy. You can say no in the cookie banner, or turn it off in your browser.` : "We do not use advertising or retargeting pixels."} You can clear or block cookies and local storage in your browser settings, but your cart may not persist and checkout may not work.</p>
      </LegalSection>

      <LegalSection id="use" title="How we use information">
        <LegalList items={[
          "Take payment, place your order with the brand, deliver it, and handle cancellations, returns and refunds.",
          "Send you order emails: confirmation, shipping and tracking, delays, cancellations and refunds.",
          "Answer your questions and give support.",
          "Operate, maintain and secure the site, search and cart.",
          "Understand what shoppers search for, view and buy so we can improve the site.",
          "Measure which pages and campaigns bring shoppers.",
          "Detect and prevent fraud, abuse and automated traffic.",
          "Keep records we need for tax, accounting and legal reasons.",
        ]} />
      </LegalSection>

      <LegalSection id="sharing" title="Who we share it with">
        <p>We share information only as needed to run Street and deliver your order:</p>
        <LegalList items={[
          <><strong>Brands.</strong> To fulfil your order we give the brand your name, delivery address, email and phone number (if you gave one), the items you ordered and any note you added. The brand and its shipping carriers use these only to ship your order, but they have their own privacy practices.</>,
          <><strong>Stripe</strong> processes your payment and helps prevent fraud.</>,
          <><strong>Service providers</strong> that host and operate the site, send email, provide analytics, and help with customer support. They may process data only on our behalf.</>,
          <><strong>Legal and safety.</strong> We may disclose information if required by law, to respond to a payment dispute, or to protect rights, safety or the integrity of the service.</>,
          <><strong>Business transfers.</strong> If Street is involved in a merger, acquisition or sale of assets, information may be transferred as part of that transaction.</>,
        ]} />
        <p>{pixels ? `We do not sell personal information. The ${pixels} pixel, when it is on, sends the advertising company information about how you use Street so it can measure and show our ads.` : "We do not sell personal information and we do not share it for cross-context behavioral advertising."}</p>
      </LegalSection>

      <LegalSection id="brands" title="Information about brands">
        <p>Street lists product information from brand websites, such as product names, images, prices and availability. We may also collect publicly listed business contact details (for example a contact email on a brand&rsquo;s site) to place orders, to notify the brand that it is listed, and to invite it to correct or remove its listing. Brand emails include an unsubscribe link, and any brand can ask us to stop contacting it or to remove its listing at any time by emailing the address below.</p>
      </LegalSection>

      <LegalSection id="retention" title="Retention">
        <p>We keep order records for as long as we need them to handle returns and disputes and to meet tax, accounting and legal duties, which is usually several years. Sign-in codes expire within minutes. Usage data is kept for as long as it is useful for analytics, security and reporting, and then deleted or aggregated. Correspondence is kept as long as needed to handle your request. Browser identifiers expire as described above or when you clear them.</p>
      </LegalSection>

      <LegalSection id="choices" title="Your choices and rights">
        <LegalList items={[
          "Clear cookies and local storage in your browser at any time, or use your browser’s privacy controls.",
          "Opt out of Google Analytics with Google’s browser add-on (tools.google.com/dlpage/gaoptout).",
          "Unsubscribe from marketing emails with the link in any email. Order emails about an order you placed are not marketing.",
          "Ask us what personal information we hold about you, or to correct or delete it. We may have to keep order records the law requires.",
          "Brands can ask us to correct, update or remove their listing and to stop emailing them.",
        ]} />
        <p>Depending on where you live (for example California, other U.S. states, the EEA or the UK), you may have additional rights such as access, deletion, correction, portability, and the right to object to or restrict certain processing. To exercise a right, email us. We will respond within the time required by applicable law and may need to verify your request. We do not discriminate against anyone for exercising privacy rights. Street does not currently respond to Do Not Track or Global Privacy Control signals.</p>
      </LegalSection>

      <LegalSection id="security" title="Security">
        <p>We use reasonable technical and organizational measures to protect information, including encrypted connections, hashed sign-in codes and restricted access to our systems. Card details are handled by Stripe and never reach our servers. No method of transmission or storage is completely secure, so we cannot guarantee absolute security.</p>
      </LegalSection>

      <LegalSection id="children" title="Children">
        <p>Street is not directed to children under 13, and we do not knowingly collect personal information from them. If you believe a child has provided us information, contact us and we will delete it.</p>
      </LegalSection>

      <LegalSection id="transfers" title="International visitors">
        <p>Street is operated from the United States, and information is processed there and in other countries where our providers operate. When you order from outside the United States, your delivery details are sent to the brand and its carriers so they can ship to you. By using the site you understand your information may be transferred to countries whose data protection laws differ from your own.</p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to this policy">
        <p>We may update this policy from time to time. The &ldquo;Last updated&rdquo; date at the top shows the latest revision, and material changes will be reflected on this page.</p>
      </LegalSection>

      <LegalSection id="contact" title="Contact">
        <p>Questions, requests or removal notices: <a href="mailto:privacy@streetdotcom.com">privacy@streetdotcom.com</a>. For the rules of using Street, see our <a href="/terms">Terms of Service</a>.</p>
      </LegalSection>
    </LegalPage>
  );
}
