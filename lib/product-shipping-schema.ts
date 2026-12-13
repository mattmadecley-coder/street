import type { StreetProduct } from "@/lib/catalog";

// A destination-specific live quote can replace the fallback on Shopify variants.
// Omit estimates when a single rate cannot describe the offer.
export function shippingDetails(product: StreetProduct) {
  const rate = product.brandShipping;
  if (!rate || product.resaleEnabled === false || rate.cents == null ||
      !Number.isSafeInteger(rate.cents) || rate.cents < 0 ||
      product.variants?.some(v => /^\d+$/.test(v.externalId))) return undefined;
  const countries = rate.countries?.length ? rate.countries : ["US"];
  const details = [...new Set(countries)].filter(country => /^[A-Z]{2}$/.test(country)).map(country => ({
    "@type": "OfferShippingDetails",
    shippingDestination: { "@type": "DefinedRegion", addressCountry: country },
    shippingRate: { "@type": "MonetaryAmount", value: (rate.cents! / 100).toFixed(2), currency: "USD" },
  }));
  return details.length ? details : undefined;
}
