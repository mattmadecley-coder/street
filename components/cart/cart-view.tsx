"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CatalogImage } from "@/components/catalog-image";
import { MAX_CART_QUANTITY, useCart, type CartItem } from "@/components/cart-context";
import { trackStreetEvent } from "@/components/analytics-tracker";
import { formatCents } from "@/lib/money";
import type { PublicQuote } from "@/lib/checkout-public";

type QuoteLine = PublicQuote["lines"][number];

/** Problems that stop checkout. Shipping and "closed" are dealt with at checkout itself. */
const BLOCKING = new Set(["empty", "not_found", "choose_size", "sold_out", "unavailable", "quantity", "country"]);

function matchLine(quote: PublicQuote | null, item: CartItem): QuoteLine | null {
  if (!quote) return null;
  const exact = quote.lines.find((line) => line.productId === item.productId && line.variantId === (item.variantId ?? null));
  if (exact) return exact;
  // A one-size product has no variant in the cart; the server fills in its only variant.
  return item.variantId ? null : quote.lines.find((line) => line.productId === item.productId) ?? null;
}

export function CartView() {
  const { items, ready, setQuantity, removeItem, setNote, setPrice } = useCart();
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [failed, setFailed] = useState(false);

  const cartLines = useMemo(
    () => items.map((item) => ({ productId: item.productId, variantId: item.variantId ?? null, quantity: item.quantity, note: item.note ?? "", seenPriceCents: Math.round(item.price * 100) })),
    [items],
  );
  const signature = JSON.stringify(cartLines.map((line) => [line.productId, line.variantId, line.quantity]));

  useEffect(() => {
    if (!ready || !cartLines.length) {
      setQuote(null);
      return;
    }
    const controller = new AbortController();
    fetch("/api/checkout/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ items: cartLines, destination: { country: "US" } }),
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as { quote?: PublicQuote } | null;
        if (!response.ok || !data?.quote) throw new Error("quote failed");
        setQuote(data.quote);
        setFailed(false);
        // A lower price is just taken. A higher one is shown below and taken when the shopper checks out.
        for (const item of items) {
          const line = matchLine(data.quote, item);
          if (line && line.unitCents < Math.round(item.price * 100)) setPrice(item.key, line.unitCents / 100);
        }
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
    // The signature covers what the server needs to price; notes and prices do not change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready]);

  if (!ready) return <div className="ct-empty" aria-busy="true"><p>Loading your cart…</p></div>;

  if (!items.length) {
    return (
      <div className="ct-empty">
        <h1>Your cart is empty</h1>
        <p>Find something you like and it will show up here.</p>
        <Link className="ct-primary" href="/catalog">Shop now</Link>
      </div>
    );
  }

  // The cart uses a provisional US quote; a different permitted country can be chosen at checkout.
  const provisionalCountryIssue = quote?.issues.some((issue) => issue.code === "country") ?? false;
  const canChooseDestination = (quote?.supportedCountries?.length ?? 0) > 0;
  const blocking = (quote?.issues ?? []).filter((issue) => BLOCKING.has(issue.code) && (issue.code !== "country" || !canChooseDestination));
  const increases = quote?.priceIncreases ?? [];
  const localSubtotalCents = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0);
  const subtotalCents = quote && !blocking.length && !provisionalCountryIssue ? quote.subtotalCents : localSubtotalCents;
  const count = items.reduce((sum, item) => sum + item.quantity, 0);

  function acceptIncreases() {
    for (const item of items) {
      const line = matchLine(quote, item);
      if (line && line.unitCents > Math.round(item.price * 100)) setPrice(item.key, line.unitCents / 100);
    }
  }

  function startCheckout() {
    acceptIncreases();
    try { window.sessionStorage.setItem("street-checkout-entry", "cart"); } catch {}
    void trackStreetEvent("cart_checkout_click", {
      sourceComponent: "cart",
      price: subtotalCents / 100,
      metadata: { subtotal: subtotalCents / 100, lines: items.length, entryPoint: "cart" },
    });
  }

  return (
    <div className="ct-layout">
      <section className="ct-main" aria-label="Items in your cart">
        <h1>Your cart <span className="ct-count">({count})</span></h1>

        {blocking.map((issue, index) => <p className="ct-alert" role="alert" key={`${issue.code}-${index}`}>{issue.message}</p>)}
        {increases.length ? (
          <p className="ct-info" role="status">
            {increases.length === 1 ? `The price of ${increases[0].title} went up` : "Some prices went up"} since you added {increases.length === 1 ? "it" : "them"}. The prices below are current.
          </p>
        ) : null}
        {failed && !quote ? <p className="ct-info" role="status">We could not check prices just now. You can still continue to checkout.</p> : null}

        <ul className="ct-list">
          {items.map((item) => {
            const line = matchLine(quote, item);
            const unitCents = line?.unitCents ?? Math.round(item.price * 100);
            const max = Math.min(MAX_CART_QUANTITY, line?.maxQuantity ?? MAX_CART_QUANTITY);
            const problem = blocking.find((issue) => issue.productId === item.productId && (issue.variantId ?? null) === (line?.variantId ?? item.variantId ?? null));
            return (
              <li className="ct-item" key={item.key} data-problem={problem ? "yes" : undefined}>
                <Link className="ct-thumb" href={`/products/${item.slug}`} aria-label={item.title}>
                  {item.image ? <CatalogImage src={item.image} widthHint={240} alt="" fill sizes="96px" style={{ objectFit: "contain" }} /> : null}
                </Link>
                <div className="ct-body">
                  <div className="ct-top">
                    <div>
                      <p className="ct-brand">{item.brandName}</p>
                      <Link className="ct-title" href={`/products/${item.slug}`}>{item.title}</Link>
                      {item.variantLabel ? <p className="ct-meta">{item.variantLabel}</p> : null}
                      {line?.shipsLine ? <p className="ct-ships">{line.shipsLine}</p> : null}
                    </div>
                    <p className="ct-price">{formatCents(unitCents * item.quantity)}</p>
                  </div>
                  {item.note !== undefined ? (
                    <label className="ct-note">
                      <span>Note for this item (optional)</span>
                      <input value={item.note} maxLength={300} onChange={(event) => setNote(item.key, event.target.value)} placeholder="Size, color, anything we should know" />
                    </label>
                  ) : null}
                  <div className="ct-actions">
                    <div className="ct-qty" role="group" aria-label={`Quantity for ${item.title}`}>
                      <button type="button" onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label="One less">−</button>
                      <span aria-live="polite">{item.quantity}</span>
                      <button type="button" onClick={() => setQuantity(item.key, Math.min(max, item.quantity + 1))} disabled={item.quantity >= max} aria-label="One more">+</button>
                    </div>
                    <button type="button" className="ct-remove" onClick={() => removeItem(item.key)}>Remove</button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <aside className="ct-summary" aria-label="Order summary">
        <dl>
          <div><dt>Subtotal</dt><dd>{formatCents(subtotalCents)}</dd></div>
          <div className="ct-muted"><dt>Shipping</dt><dd>Calculated at checkout</dd></div>
        </dl>
        {blocking.length ? (
          <>
            <button type="button" className="ct-primary" disabled>Checkout</button>
            <p className="ct-muted">Remove the items marked above to continue.</p>
          </>
        ) : (
        <Link className="ct-primary" href="/checkout" onClick={startCheckout}>Checkout</Link>
        )}
        <Link className="ct-secondary" href="/catalog">Keep shopping</Link>
        <p className="ct-muted ct-assure">30-day returns on unused items. Secure payment.</p>
      </aside>
    </div>
  );
}
