import { shipsLine, type PriceIncrease, type Quote, type QuoteIssue } from "@/lib/checkout-quote";

/** What the browser is allowed to see of a quote: no brand costs, no store addresses. */
export type PublicQuote = {
  lines: Array<{
    productId: string; variantId: string | null; slug: string; title: string; variantLabel: string; brandSlug: string; brandName: string; image: string | null;
    quantity: number; unitCents: number; lineCents: number; note: string; shipsLine: string | null;
    fulfillment: { shipDaysMin: number | null; shipDaysMax: number | null; note: string | null };
    maxQuantity: number;
  }>;
  groups: Array<{ brandSlug: string; brandName: string; subtotalCents: number; shipping: { name: string; cents: number; daysMin: number | null; daysMax: number | null } | null }>;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  processingFeeCents: number;
  totalCents: number;
  country: string;
  supportedCountries: string[];
  issues: QuoteIssue[];
  priceIncreases: PriceIncrease[];
  hasPreorder: boolean;
  dutiesApply: boolean;
};

export function publicQuote(quote: Quote, supportedCountries: string[] = []): PublicQuote {
  return {
    lines: quote.lines.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      slug: line.slug,
      title: line.title,
      variantLabel: line.variantLabel,
      brandSlug: line.brandSlug,
      brandName: line.brandName,
      image: line.image,
      quantity: line.quantity,
      unitCents: line.unitCents,
      lineCents: line.lineCents,
      note: line.note,
      shipsLine: shipsLine(line.fulfillment),
      fulfillment: { shipDaysMin: line.fulfillment.shipDaysMin, shipDaysMax: line.fulfillment.shipDaysMax, note: line.fulfillment.note },
      maxQuantity: line.maxQuantity,
    })),
    groups: quote.groups.map((group) => ({
      brandSlug: group.brandSlug,
      brandName: group.brandName,
      subtotalCents: group.subtotalCents,
      shipping: group.shipping ? { name: group.shipping.name, cents: group.shipping.cents, daysMin: group.shipping.daysMin, daysMax: group.shipping.daysMax } : null,
    })),
    subtotalCents: quote.subtotalCents,
    shippingCents: quote.shippingCents,
    taxCents: quote.taxCents,
    processingFeeCents: quote.processingFeeCents,
    totalCents: quote.totalCents,
    country: quote.country,
    supportedCountries,
    issues: quote.issues,
    priceIncreases: quote.priceIncreases,
    hasPreorder: quote.hasPreorder,
    dutiesApply: quote.dutiesApply,
  };
}
