"use client";

import { useEffect, useState } from "react";
import { trackStreetEvent } from "@/components/analytics-tracker";
import { CONSENT_EVENT, trackingAllowedNow } from "@/lib/consent";

const inFlightPurchases = new Set<string>();

/**
 * Records one "purchase" for a paid order, once per browser (a refresh or a return to the page never counts it twice).
 * It waits for the cookie answer where one is needed, and it is not marked as done until it has actually been sent.
 */
export function PurchaseTracker({ orderNumber, totalCents, shippingCents, itemCount, test, items }: {
  orderNumber: string;
  totalCents: number;
  shippingCents: number;
  itemCount: number;
  test: boolean;
  items: Array<{ productId: string | null; title: string; brandSlug: string | null; quantity: number; unitPriceCents: number }>;
}) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick((value) => value + 1);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);

  useEffect(() => {
    const key = `street-purchase-sent-${orderNumber}`;
    try {
      if (window.localStorage.getItem(key)) return;
      if (!trackingAllowedNow(window.localStorage, Date.now())) return;
    } catch {
      return;
    }
    if (inFlightPurchases.has(key)) return;
    inFlightPurchases.add(key);
    void trackStreetEvent("purchase", {
      price: totalCents / 100,
      sourceComponent: "checkout_success",
      metadata: {
        orderNumber,
        shipping: shippingCents / 100,
        items: itemCount,
        test,
        lineItems: items.map((item) => ({
          productId: item.productId,
          title: item.title,
          brandSlug: item.brandSlug,
          quantity: item.quantity,
          unitPrice: item.unitPriceCents / 100,
        })),
      },
    }).then((sent) => {
      if (!sent) return;
      try { window.localStorage.setItem(key, "1"); } catch {}
    }).finally(() => {
      inFlightPurchases.delete(key);
    });
  }, [orderNumber, totalCents, shippingCents, itemCount, test, items, tick]);

  return null;
}
