import type { Metadata } from "next";
import { Suspense } from "react";
import Script from "next/script";
import { GoogleAnalytics } from "@next/third-parties/google";
import "./globals.css";
import "./commerce.css";
import "./mobile.css";
import "./catalog-polish.css";
import "./consent.css";
import "./a11y.css";
import "./tablet.css";
import { SiteMascot } from "@/components/mascot/site-mascot";
import { CartProvider } from "@/components/cart-context";
import { SavedProvider } from "@/components/saved-context";
import { AnalyticsTracker } from "@/components/analytics-tracker";
import { CatalogAnalytics } from "@/components/catalog-analytics";
import { EmailPopupLoader } from "@/components/email-popup-loader";
import { ConsentBanner } from "@/components/consent-banner";
import { SkipLink } from "@/components/skip-link";
import { isStagingSite } from "@/lib/site-env";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
// Staging never reports to the real analytics property (set a separate staging id to test the tags).
const onStaging = isStagingSite();
const googleAnalyticsId = onStaging ? process.env.NEXT_PUBLIC_GA_STAGING_ID : (process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "G-E621RKXPX3");
// Cloudflare Web Analytics token from dashboard > Analytics & Logs > Web Analytics > Add a site.
// It's meant to be public (it ships in every page's HTML), so no fallback secret to worry about here.
const cloudflareBeaconToken = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN;
const title = "Street — Independent streetwear, shipped worldwide";
// Homepage <title> also carries "streetdotcom" so a search for the domain-style
// name matches the page text exactly, not just the URL.
const homeTitle = "Street (streetdotcom) — Independent streetwear, shipped worldwide";
const description = "Street (streetdotcom) is an online store for independent streetwear brands. Shop every label in one place with one checkout, worldwide shipping and 30-day returns.";

// Structured data: tells Google the site's name is "Street" (also known as
// "streetdotcom"), which is what shows as the site name in search results,
// and links the official Instagram account to the site.
const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: `${siteUrl}/`,
      name: "Street",
      alternateName: ["streetdotcom", "Street.com", "streetdotcom.com"],
      description,
      publisher: { "@id": `${siteUrl}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${siteUrl}/catalog?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "Street",
      alternateName: "streetdotcom",
      url: `${siteUrl}/`,
      logo: `${siteUrl}/icon.png`,
      sameAs: ["https://www.instagram.com/streetdotcomstreetwear/"],
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  applicationName: "Street",
  title: { default: homeTitle, template: "%s · Street" },
  description,
  other: { "street-easter-egg": "Shout out Face Smash" },
  // Routes below override this with their own path; this default covers
  // the homepage and any route that doesn't set its own canonical.
  alternates: { canonical: "/" },
  ...(onStaging ? { robots: { index: false, follow: false, nocache: true } } : {}),
  openGraph: {
    type: "website",
    siteName: "Street",
    title,
    description,
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Street — independent streetwear" }],
  },
  twitter: { card: "summary_large_image", title, description, images: ["/opengraph-image"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {googleAnalyticsId ? (
          // Until a visitor's choice is known, Google's tag may not store anything. The banner (or the region check) updates this.
          <Script id="consent-default" strategy="beforeInteractive">
            {`window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments)};gtag("consent","default",{analytics_storage:"denied",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",wait_for_update:600});`}
          </Script>
        ) : null}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
        />
        <SkipLink />
        <CartProvider>
          <SavedProvider>
            {children}
            <SiteMascot />
            <Suspense fallback={null}>
              <AnalyticsTracker />
              <CatalogAnalytics />
              <EmailPopupLoader />
              <ConsentBanner />
            </Suspense>
          </SavedProvider>
        </CartProvider>
      </body>
      {googleAnalyticsId ? <GoogleAnalytics gaId={googleAnalyticsId} /> : null}
      {cloudflareBeaconToken && !onStaging ? (
        <Script
          defer
          src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon={JSON.stringify({ token: cloudflareBeaconToken })}
        />
      ) : null}
    </html>
  );
}
