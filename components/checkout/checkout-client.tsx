"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
// Use the pure loader here. The default @stripe/stripe-js entry point starts
// loading Stripe.js as soon as the module is imported. On a client-rendered
// Next page that can race the React Elements provider and leave its promise
// pending forever, which results in empty Address/Payment containers.
import { loadStripe } from "@stripe/stripe-js/pure";
import { CardElement, Elements, useElements, useStripe } from "@stripe/react-stripe-js";
import { CatalogImage } from "@/components/catalog-image";
import { useCart } from "@/components/cart-context";
import { trackStreetEvent } from "@/components/analytics-tracker";
import { formatCents, transitText } from "@/lib/money";
import type { PublicQuote } from "@/lib/checkout-public";
import { isAddressComplete, isPostalValid, isStateRequired, normalizePostalCode, postalLabel } from "@/lib/checkout-destination";

type QuoteMeta = { checkoutOpen: boolean; returnDays: number; testMode: boolean; paymentsReady: boolean };
type QuoteOutcome = "quoted" | "fallback" | "unavailable" | "cart_issue" | "network_error" | "http_error" | "timeout";
type QuoteResponse = QuoteMeta & { quote: PublicQuote; shippingOutcome: QuoteOutcome | "not_requested" };
const QUOTE_TIMEOUT_MS = 25_000;
const COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
const ADDRESS_OUTCOMES = new Set<QuoteOutcome>(["quoted", "fallback", "unavailable", "cart_issue"]);
type Address = { name: string; phone: string; line1: string; line2: string; city: string; state: string; postalCode: string; country: string };
type Attempt = { signature: string; clientSecret: string; orderId: string; token: string; returnUrl: string };

const EMPTY_ADDRESS: Address = { name: "", phone: "", line1: "", line2: "", city: "", state: "", postalCode: "", country: "US" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z0-9-]{2,}$/i;
const DEFAULT_DELIVERY = { min: 7, max: 14 };

const APPEARANCE = {
  theme: "stripe" as const,
  // Keep Stripe's iframe controls aligned with Street's square-corner system.
  variables: { colorPrimary: "#101010", colorText: "#101010", colorDanger: "#b3261e", fontFamily: "Arial, Helvetica, sans-serif", borderRadius: "0px", spacingUnit: "4px", fontSizeBase: "16px" },
  rules: { ".Input": { padding: "12px" }, ".Label": { fontWeight: "600" } },
};

function readAttribution() {
  try {
    const params = new URLSearchParams(window.location.search);
    const session = JSON.parse(window.localStorage.getItem("street-session-v1") ?? "null") as { id?: unknown } | null;
    const stored = JSON.parse(window.localStorage.getItem("street-attribution-v1") ?? "null") as { utmSource?: unknown; utmMedium?: unknown; utmCampaign?: unknown } | null;
    return {
      anonymousUserId: window.localStorage.getItem("street-visitor-v1") ?? undefined,
      sessionId: typeof session?.id === "string" ? session.id : undefined,
      // A campaign may have landed on an earlier page, so prefer the first-party
      // attribution record and only use checkout's query string as a fallback.
      utmSource: typeof stored?.utmSource === "string" ? stored.utmSource : params.get("utm_source") ?? undefined,
      utmMedium: typeof stored?.utmMedium === "string" ? stored.utmMedium : params.get("utm_medium") ?? undefined,
      utmCampaign: typeof stored?.utmCampaign === "string" ? stored.utmCampaign : params.get("utm_campaign") ?? undefined,
    };
  } catch {
    return {};
  }
}

export function CheckoutClient({ publishableKey, initialEmail }: { publishableKey: string | null; initialEmail: string }) {
  const { items, ready } = useCart();
  const stripePromise = useMemo(() => (publishableKey ? loadStripe(publishableKey) : null), [publishableKey]);
  const [stripeState, setStripeState] = useState<"loading" | "ready" | "error">(publishableKey ? "loading" : "error");
  const [address, setAddress] = useState<Address>(EMPTY_ADDRESS);
  const [meta, setMeta] = useState<QuoteMeta | null>(null);
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [acceptedQuoteKey, setAcceptedQuoteKey] = useState("");
  const [quoteError, setQuoteError] = useState("");
  const [firstAmount, setFirstAmount] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);

  const cartLines = useMemo(
    () => items.map((item) => ({ productId: item.productId, variantId: item.variantId ?? null, quantity: item.quantity, note: item.note ?? "", seenPriceCents: Math.round(item.price * 100) })),
    [items],
  );
  // A country-only provisional quote keeps eligible destinations visible. Do
  // not send partial addresses or start shipping requests while fields are typed.
  const addressComplete = Boolean(quote?.supportedCountries?.includes(address.country) && isAddressComplete(address));
  const destination = addressComplete
    ? { name: address.name.trim(), line1: address.line1.trim(), line2: address.line2.trim(),
        city: address.city.trim(), state: address.state.trim(), postalCode: normalizePostalCode(address.country, address.postalCode) ?? "",
        country: address.country }
    : { country: address.country };
  const quoteKey = JSON.stringify([cartLines, destination, refresh]);
  const quoteCurrent = Boolean(quote && acceptedQuoteKey === quoteKey && quote.country === address.country);

  useEffect(() => {
    if (!stripePromise) {
      setStripeState("error");
      return;
    }
    let active = true;
    setStripeState("loading");
    stripePromise.then((stripe) => {
      if (active) setStripeState(stripe ? "ready" : "error");
    }).catch(() => {
      if (active) setStripeState("error");
    });
    return () => { active = false; };
  }, [stripePromise]);

  // The server said the price changed while paying: get a fresh quote.
  useEffect(() => {
    const onRequote = () => setRefresh((value) => value + 1);
    window.addEventListener("street:requote", onRequote);
    return () => window.removeEventListener("street:requote", onRequote);
  }, []);

  useEffect(() => {
    if (!ready || !cartLines.length) return;
    const controller = new AbortController();
    let superseded = false;
    let timeout: number | undefined;
    setQuoting(true);
    setQuoteError("");
    const timer = window.setTimeout(async () => {
      const started = performance.now();
      let timedOut = false;
      // Use existing analytics consent; no address, ZIP, cart, or error text.
      const recordResult = (outcome: QuoteOutcome) => {
        if (superseded || !addressComplete) return;
        void trackStreetEvent("checkout_shipping_quote_result", {
          sourceComponent: "checkout",
          metadata: { outcome, durationMs: Math.min(120_000, Math.max(0, Math.round(performance.now() - started))) },
        });
      };
      if (addressComplete) {
        void trackStreetEvent("checkout_shipping_quote_requested", { sourceComponent: "checkout" });
      }
      timeout = window.setTimeout(() => {
        if (superseded) return;
        timedOut = true;
        recordResult("timeout");
        controller.abort();
        setQuoteError("Shipping is taking longer than expected. Please retry.");
        setQuoting(false);
      }, QUOTE_TIMEOUT_MS);
      try {
        const response = await fetch("/api/checkout/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ items: cartLines, destination }),
        });
        const data = (await response.json().catch(() => null)) as (QuoteResponse & { error?: string }) | null;
        if (superseded) return;
        if (timedOut) return;
        if (!response.ok || !data?.quote) {
          recordResult("http_error");
          setQuoteError(data?.error ?? "We could not price your cart. Please retry.");
          return;
        }
        if (data.quote.country !== destination.country) {
          recordResult("http_error");
          setQuoteError("We could not confirm shipping. Please retry.");
          return;
        }
        const quoted = data.quote.groups.length > 0 && data.quote.issues.length === 0 && data.quote.groups.every((group) => group.shipping);
        const outcome = ADDRESS_OUTCOMES.has(data.shippingOutcome as QuoteOutcome)
          ? data.shippingOutcome as QuoteOutcome
          : quoted ? "quoted" : data.quote.issues.some((issue) => issue.code !== "shipping") ? "cart_issue" : "unavailable";
        recordResult(outcome);
        setQuote(data.quote);
        setAcceptedQuoteKey(quoteKey);
        setMeta({ checkoutOpen: data.checkoutOpen, returnDays: data.returnDays, testMode: data.testMode, paymentsReady: data.paymentsReady });
        setFirstAmount((current) => current ?? data.quote.totalCents);
        setQuoteError("");
      } catch (error: unknown) {
        if (superseded) return;
        if (timedOut) return;
        if ((error as { name?: string })?.name !== "AbortError") {
          recordResult("network_error");
          setQuoteError("We could not price your cart. Please retry.");
        }
      } finally {
        if (timeout !== undefined) window.clearTimeout(timeout);
        if (!superseded) setQuoting(false);
      }
    }, 350);
    return () => {
      superseded = true;
      controller.abort();
      window.clearTimeout(timer);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
    // quoteKey holds everything the price depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, ready]);

  // One "checkout started" per visit to this page, once the first price is on screen.
  const startedTracked = useRef(false);
  useEffect(() => {
    if (startedTracked.current || !quote) return;
    startedTracked.current = true;
    let entryPoint = "unknown";
    try { entryPoint = window.sessionStorage.getItem("street-checkout-entry") ?? "unknown"; } catch {}
    void trackStreetEvent("checkout_started", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { lines: quote.lines.length, brands: quote.groups.length, entryPoint },
    });
  }, [quote]);

  if (!ready) return <div className="co-loading" aria-busy="true">Loading your cart…</div>;
  if (!cartLines.length) {
    return (
      <div className="co-empty">
        <h1>Your cart is empty</h1>
        <p>Add something and come back to check out.</p>
        <Link className="co-button" href="/catalog">Keep shopping</Link>
      </div>
    );
  }
  if (!publishableKey || !stripePromise || stripeState === "error") {
    return (
      <div className="co-empty">
        <h1>Checkout is temporarily unavailable</h1>
        <p>We couldn’t load the secure payment form. Please refresh and try again.</p>
        <Link className="co-button" href="/cart">Back to cart</Link>
      </div>
    );
  }
  if (stripeState === "loading") {
    return <div className="co-loading" aria-busy="true">Loading secure checkout…</div>;
  }
  if (!quote || firstAmount == null) {
    return <div className="co-loading" aria-busy={!quoteError}>
      {quoteError || "Getting your total."}
      {quoteError ? <div><button className="co-link-button" type="button" onClick={() => setRefresh((value) => value + 1)}>Retry price and shipping</button></div> : null}
    </div>;
  }

  return (
    <Elements stripe={stripePromise} options={{ appearance: APPEARANCE }}>
      <CheckoutForm quote={quote} meta={meta} quoting={quoting || (!quoteCurrent && !quoteError)} quoteCurrent={quoteCurrent} quoteKey={acceptedQuoteKey} quoteError={quoteError} setAddress={setAddress} initialEmail={initialEmail} address={address} />
    </Elements>
  );
}

function CheckoutForm({ quote, meta, quoting, quoteCurrent, quoteKey, quoteError, address, setAddress, initialEmail }: {
  quote: PublicQuote;
  meta: QuoteMeta | null;
  quoting: boolean;
  quoteCurrent: boolean;
  quoteKey: string;
  quoteError: string;
  address: Address;
  setAddress: (address: Address) => void;
  initialEmail: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [email, setEmail] = useState(initialEmail);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [note, setOrderNote] = useState("");
  const [paymentComplete, setPaymentComplete] = useState(false);
  const [preorderOk, setPreorderOk] = useState(false);
  const [dutiesOk, setDutiesOk] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<Attempt | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const addressTracked = useRef(false);
  const shippingQuoteKey = useRef("");
  const paymentReadyTracked = useRef(false);
  const fieldProgressKey = useRef("");
  const [postalTouched, setPostalTouched] = useState(false);
  const countries = useMemo(() => (quote.supportedCountries ?? []).map((country) => ({
    code: country, label: COUNTRY_NAMES.of(country) ?? country,
  })).sort((a, b) => a.label.localeCompare(b.label)), [quote.supportedCountries]);
  const countrySupported = countries.some((option) => option.code === address.country);
  const postalValid = isPostalValid(address.country, address.postalCode);
  const postalInvalid = postalTouched && countrySupported && !postalValid;
  const normalizedPostal = normalizePostalCode(address.country, address.postalCode);
  const addressComplete = countrySupported && isAddressComplete(address);
  const stateRequired = isStateRequired(address.country);
  const stateLabel = address.country === "US" ? "State" : address.country === "CA" ? "Province / territory" : "State / region";
  const postalName = postalLabel(address.country);

  const waitingForShipping = !quoteCurrent || !quote.groups.length || quote.groups.some(group => !group.shipping);
  const hasIssues = quote.issues.length > 0;
  const closed = meta?.checkoutOpen === false;
  const emailValid = EMAIL.test(email.trim());
  const canPay = Boolean(stripe && elements) && quoteCurrent && addressComplete && !waitingForShipping && !paying && !quoting && !quoteError && !hasIssues && !closed && quote.totalCents >= 50;
  const acknowledgementsReady = (!quote.hasPreorder || preorderOk) && (!quote.dutiesApply || dutiesOk);
  const completedFields = [
    emailValid ? "email" : null,
    address.name.trim() ? "name" : null,
    address.line1.trim() ? "address" : null,
    address.city.trim() ? "city" : null,
    stateRequired && address.state.trim() ? "state" : null,
    countrySupported && postalValid ? "postal_code" : null,
    paymentComplete ? "card" : null,
  ].filter((field): field is string => Boolean(field));

  useEffect(() => {
    const key = completedFields.join(",");
    if (key === fieldProgressKey.current || !completedFields.length) return;
    const previous = new Set(fieldProgressKey.current ? fieldProgressKey.current.split(",") : []);
    fieldProgressKey.current = key;
    void trackStreetEvent("checkout_field_progress", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { completedFields: completedFields.length, requiredFields: stateRequired ? 7 : 6, newlyCompleted: completedFields.filter((field) => !previous.has(field)) },
    });
  }, [completedFields, quote.totalCents, stateRequired]);

  useEffect(() => {
    if (!addressComplete || addressTracked.current) return;
    addressTracked.current = true;
    void trackStreetEvent("checkout_address_completed", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { requiredFields: stateRequired ? 5 : 4 },
    });
  }, [addressComplete, quote.totalCents, stateRequired]);

  useEffect(() => {
    if (!addressComplete || !quoteCurrent || quoting || quoteError || hasIssues || waitingForShipping) return;
    if (shippingQuoteKey.current === quoteKey) return;
    shippingQuoteKey.current = quoteKey;
    void trackStreetEvent("checkout_shipping_quoted", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { shippingCents: quote.shippingCents, taxCents: quote.taxCents, groups: quote.groups.length },
    });
  }, [addressComplete, quote, quoteCurrent, quoteKey, quoting, quoteError, hasIssues, waitingForShipping]);

  useEffect(() => {
    if (!paymentComplete || !addressComplete || !emailValid || !acknowledgementsReady || !quoteCurrent || waitingForShipping || hasIssues || quoting || quoteError || paymentReadyTracked.current) return;
    paymentReadyTracked.current = true;
    void trackStreetEvent("checkout_payment_ready", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { shippingQuoted: !quote.groups.some((group) => !group.shipping) },
    });
  }, [paymentComplete, addressComplete, emailValid, acknowledgementsReady, quoteCurrent, waitingForShipping, hasIssues, quoting, quoteError, quote.totalCents, quote.groups]);

  const trackValidationFailure = useCallback((reason: string) => {
    void trackStreetEvent("checkout_validation_failed", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { reason },
    });
  }, [quote.totalCents]);

  const trackPaymentFailure = useCallback((stage: string, reason: string, code?: string) => {
    void trackStreetEvent("checkout_payment_failed", {
      price: quote.totalCents / 100,
      sourceComponent: "checkout",
      metadata: { stage, reason, code: code || undefined },
    });
  }, [quote.totalCents]);

  const pay = useCallback(async () => {
    if (!stripe || !elements || !canPay) return;
    setError("");
    if (!emailValid) {
      setError("Enter a valid email address.");
      trackValidationFailure("email_invalid");
      emailRef.current?.focus();
      return;
    }
    if (!addressComplete) {
      setError("Enter your full delivery address.");
      trackValidationFailure("address_incomplete");
      return;
    }
    if (quote.hasPreorder && !preorderOk) {
      setError("Please confirm the pre-order note below.");
      trackValidationFailure("preorder_ack_missing");
      return;
    }
    if (quote.dutiesApply && !dutiesOk) {
      setError("Please confirm the import duties note below.");
      trackValidationFailure("duties_ack_missing");
      return;
    }
    setPaying(true);
    try {
      const card = elements.getElement(CardElement);
      if (!card || !paymentComplete) {
        setError("Enter your card details.");
        trackValidationFailure("card_incomplete");
        return;
      }
      const shipTo = { ...address, postalCode: normalizedPostal ?? "" };
      const signature = JSON.stringify([quote.totalCents, quote.lines.map((l) => [l.productId, l.variantId, l.quantity, l.note]), email.trim().toLowerCase(), shipTo, note, preorderOk, dutiesOk]);
      let current = attempt.current;
      const retry = Boolean(current && current.signature === signature);
      void trackStreetEvent("checkout_payment_attempted", {
        price: quote.totalCents / 100,
        sourceComponent: "checkout",
        metadata: { retry, shippingQuoted: !quote.groups.some((group) => !group.shipping) },
      });
      if (current && current.signature === signature) {
        const response = await fetch("/api/checkout/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: quote.lines, destination: shipTo, retry: true }),
        });
        const next: PublicQuote | undefined = response.ok ? (await response.json()).quote : undefined;
        if (!next || next.country !== shipTo.country || !next.groups.length || next.groups.some((group) => !group.shipping) || next.issues.length || next.totalCents !== quote.totalCents ||
            next.lines.some((line, i) => line.unitCents !== quote.lines[i]?.unitCents)) {
          setError(next?.issues[0]?.message ?? "Please review the updated total and try again.");
          window.dispatchEvent(new Event("street:requote"));
          return;
        }
      } else {
        const response = await fetch("/api/checkout/intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: quote.lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, note: l.note })),
            email: email.trim(),
            shipTo,
            note,
            acks: { preorder: preorderOk, duties: dutiesOk },
            expectedTotalCents: quote.totalCents,
            resume: current ? { orderId: current.orderId, token: current.token } : undefined,
            attribution: readAttribution(),
          }),
        });
        const data = (await response.json().catch(() => null)) as { error?: string; clientSecret?: string; orderId?: string; token?: string; returnUrl?: string; changed?: boolean; quote?: PublicQuote } | null;
        if (!response.ok || !data?.clientSecret || !data.orderId || !data.token || !data.returnUrl) {
          setError(data?.error ?? "We could not start your payment. Please try again.");
          trackPaymentFailure("intent", data?.changed ? "quote_changed" : "intent_rejected");
          if (data?.changed || data?.quote?.issues?.length) window.dispatchEvent(new Event("street:requote"));
          return;
        }
        current = { signature, clientSecret: data.clientSecret, orderId: data.orderId, token: data.token, returnUrl: data.returnUrl };
        attempt.current = current;
      }
      if (marketingOptIn) {
        void fetch("/api/email/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), source: "checkout", pagePath: "/checkout" }),
        }).catch(() => undefined);
      }
      // The server created the PaymentIntent with the shipping address and
      // receipt email using the secret key. Do not resend address fields from
      // the publishable-key confirmation call: Stripe rejects attempts to
      // mutate secret-key-owned shipping data from the browser.
      const result = await stripe.confirmCardPayment(current.clientSecret, {
        payment_method: {
          card,
        },
      });
      if (!result.error && result.paymentIntent?.status === "succeeded") {
        window.location.assign(current.returnUrl);
        return;
      }
      if (result.error) {
        setError(result.error.message ?? "Your payment did not go through.");
        trackPaymentFailure("stripe", result.error.type ?? "payment_failed", result.error.code);
      } else {
        const status = result.paymentIntent?.status ?? "payment_incomplete";
        setError("Your payment is still being confirmed. Please check your email before trying again.");
        trackPaymentFailure("stripe", status);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      trackPaymentFailure("unexpected", "request_failed");
    } finally {
      setPaying(false);
    }
  }, [stripe, elements, canPay, emailValid, addressComplete, quote, preorderOk, dutiesOk, email, address, normalizedPostal, note, marketingOptIn, paymentComplete, trackValidationFailure, trackPaymentFailure]);

  return (
    <div className="co-layout">
      <aside className="co-summary" aria-label="Order summary">
        <Summary quote={quote} quoting={quoting} quoteCurrent={quoteCurrent} />
      </aside>

      <form className="co-form" onSubmit={(event) => {
        event.preventDefault();
        void trackStreetEvent("checkout_submit_clicked", {
          price: quote.totalCents / 100,
          sourceComponent: "checkout",
          metadata: {
            ready: canPay && paymentComplete && addressComplete && emailValid && acknowledgementsReady,
            paymentComplete,
            addressComplete,
            emailValid,
            acknowledgementsReady,
            quoting,
            quoteIssues: quote.issues.length,
          },
        });
        void pay();
      }} noValidate>
        {meta?.testMode ? <p className="co-test" role="note">Test mode: payments are not real. Use card 4242 4242 4242 4242, any future date, any code.</p> : null}
        {closed ? <p className="co-alert" role="alert">Checkout is closed right now. Please try again soon.</p> : null}
        {quoteError ? <p className="co-alert" role="alert">{quoteError}</p> : null}
        {(waitingForShipping || quoteError) && !quoting && (addressComplete || quoteError) && <button type="button" className="co-link-button" onClick={() => window.dispatchEvent(new Event("street:requote"))}>Retry price and shipping</button>}
        {quoteCurrent && quote.issues.filter(issue => issue.code !== "shipping" || (addressComplete && !quoting)).map((issue, index) => (
          <p className="co-alert" role="alert" key={`${issue.code}-${index}`}>{issue.message} <Link href="/cart">Change cart</Link></p>
        ))}
        {quoteCurrent && quote.priceIncreases.length ? <p className="co-info" role="status">A price went up since you added it. The total shown is the current price.</p> : null}

        <section className="co-section">
          <h2>Contact</h2>
          <label className="co-field">
            <span>Email</span>
            <input ref={emailRef} type="email" name="email" autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
          </label>
          <label className="co-check co-marketing-check">
            <input type="checkbox" checked={marketingOptIn} onChange={(event) => setMarketingOptIn(event.target.checked)} />
            <span>Email me about new drops, products, and offers. Unsubscribe anytime.</span>
          </label>
        </section>

        <section className="co-section">
          <h2>Delivery</h2>
          <label className="co-field">
            <span>Country / region</span>
            <select autoComplete="country" value={countrySupported ? address.country : ""} disabled={paying || !countries.length} onChange={(event) => {
              setAddress({ ...address, country: event.target.value, state: "", postalCode: "" });
              setPostalTouched(false);
              setDutiesOk(false);
              setError("");
            }} required>
              {!countrySupported && <option value="" disabled>{countries.length ? "Select a country" : "No eligible countries"}</option>}
              {countries.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <p className="co-muted">Country not listed? <Link href="/help">Contact us for delivery assistance</Link>.</p>
          {!countrySupported && <p className="co-muted" role="status">{countries.length ? "Select an eligible delivery country for this cart." : "These items cannot be shipped to the same country. Change your cart to continue."}</p>}
          <label className="co-field"><span>Full name</span><input autoComplete="name" value={address.name} onChange={(event) => setAddress({ ...address, name: event.target.value })} required /></label>
          <label className="co-field"><span>Address</span><input autoComplete="address-line1" value={address.line1} onChange={(event) => setAddress({ ...address, line1: event.target.value })} required /></label>
          <label className="co-field"><span>Apartment, suite, unit <span className="co-optional">optional</span></span><input autoComplete="address-line2" value={address.line2} onChange={(event) => setAddress({ ...address, line2: event.target.value })} /></label>
          <div className="co-field-row">
            <label className="co-field"><span>City</span><input autoComplete="address-level2" value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })} required /></label>
            <label className="co-field"><span>{stateLabel}{!stateRequired ? <span className="co-optional">optional</span> : null}</span><input autoComplete="address-level1" value={address.state} onChange={(event) => setAddress({ ...address, state: event.target.value })} required={stateRequired} /></label>
          </div>
          <div className="co-field-row">
            <label className="co-field">
              <span>{postalName}</span>
              <input autoComplete="postal-code" inputMode={address.country === "US" ? "numeric" : "text"} value={address.postalCode} maxLength={20}
                onChange={(event) => setAddress({ ...address, postalCode: event.target.value })}
                onBlur={() => {
                  setPostalTouched(true);
                  if (normalizedPostal !== null) setAddress({ ...address, postalCode: normalizedPostal });
                }}
                aria-invalid={postalInvalid} aria-describedby={postalInvalid ? "co-postal-error" : undefined} required />
              {postalInvalid && <small id="co-postal-error" className="co-field-error" role="alert">{address.country === "US" ? "Enter a ZIP code such as 12345 or 12345-6789." : address.country === "CA" ? "Enter a Canadian postal code such as A1A 1A1." : "Enter a valid postal code."}</small>}
            </label>
            <label className="co-field"><span>Phone <span className="co-optional">optional</span></span><input autoComplete="tel" type="tel" value={address.phone} onChange={(event) => setAddress({ ...address, phone: event.target.value })} /></label>
          </div>
          {addressComplete && quoteCurrent && !waitingForShipping && !hasIssues && !quoting && !quoteError ? <div className="co-delivery-estimate">
            <strong>Estimated delivery</strong>
            <span>{deliveryEstimate(quote)}</span>
            <small>We’ll email your order confirmation and tracking updates when your order ships.</small>
          </div> : null}
        </section>

        <section className="co-section">
          <h2>Note <span className="co-optional">optional</span></h2>
          <label className="co-field">
            <span className="co-sr">Order note</span>
            <textarea name="note" rows={2} maxLength={600} value={note} onChange={(event) => setOrderNote(event.target.value)} placeholder="Anything we should know? (size, color, delivery)" />
          </label>
        </section>

        <section className="co-section">
          <h2>Payment</h2>
          <label className="co-field"><span>Card details</span><div className="co-card-element"><CardElement options={{ hidePostalCode: true }} onChange={(event) => setPaymentComplete(event.complete)} /></div></label>
          <p className="co-muted co-secure">Secure payment by Stripe. We never see your card number.</p>
        </section>

        {quote.hasPreorder ? (
          <label className="co-check">
            <input type="checkbox" checked={preorderOk} onChange={(event) => setPreorderOk(event.target.checked)} />
            <span>I understand pre-order and made-to-order items ship later. I can cancel any time before they ship.</span>
          </label>
        ) : null}
        {address.country !== "US" ? (
          <label className="co-check">
            <input type="checkbox" checked={dutiesOk} onChange={(event) => setDutiesOk(event.target.checked)} />
            <span>I understand orders outside the US may have import duties and taxes. I pay them when my order is delivered.</span>
          </label>
        ) : null}

        {error ? <p className="co-alert" role="alert">{error}</p> : null}
        <p className="co-terms">
          By paying you agree to our <Link href="/terms">Terms</Link> and <Link href="/returns">Returns policy</Link> ({meta?.returnDays ?? 30}-day returns on unused items).
        </p>

        <div className="co-pay-bar">
          <button type="submit" className="co-pay" disabled={!canPay} data-ready={paymentComplete && addressComplete && emailValid ? "yes" : "no"} onClick={() => {
            void trackStreetEvent("checkout_complete_order_clicked", {
              price: quote.totalCents / 100,
              sourceComponent: "checkout",
              metadata: { ready: canPay && paymentComplete && addressComplete && emailValid && acknowledgementsReady },
            });
          }}>
            {paying ? "Processing…" : quoting ? "Updating total…" : "Complete order"}
          </button>
        </div>
      </form>
    </div>
  );
}

function Summary({ quote, quoting, quoteCurrent }: { quote: PublicQuote; quoting: boolean; quoteCurrent: boolean }) {
  const waitingForShipping = !quoteCurrent || !quote.groups.length || quote.issues.length > 0 || quote.groups.some((group) => !group.shipping);
  return (
    <div className="co-summary-inner" aria-busy={quoting}>
      <div className="co-group">
          {quote.lines.map((line) => (
            <div className="co-line" key={`${line.productId}:${line.variantId ?? ""}`}>
              <div className="co-thumb">
                {line.image ? <CatalogImage src={line.image} widthHint={160} alt="" fill sizes="64px" style={{ objectFit: "cover" }} /> : null}
                <span className="co-qty" aria-label={`Quantity ${line.quantity}`}>{line.quantity}</span>
              </div>
              <div className="co-line-copy">
                <p className="co-muted co-line-brand">{line.brandName}</p>
                <p className="co-line-title">{line.title}</p>
                {line.variantLabel ? <p className="co-muted">{line.variantLabel}</p> : null}
                {line.shipsLine ? <p className="co-ships">{line.shipsLine}</p> : null}
                {line.note ? <p className="co-muted">Note: {line.note}</p> : null}
              </div>
              <p className="co-line-price">{formatCents(line.lineCents)}</p>
            </div>
          ))}
      </div>
      <dl className="co-totals">
        <div><dt>Items</dt><dd>{formatCents(quote.subtotalCents)}</dd></div>
        <div><dt>Shipping</dt><dd>{waitingForShipping ? (quoting ? "Calculating..." : "Complete your address to see cost") : formatCents(quote.shippingCents, { free: "Free" })}</dd></div>
        {!waitingForShipping && quote.taxCents > 0 ? <div><dt>Tax</dt><dd>{formatCents(quote.taxCents)}</dd></div> : null}
        {!waitingForShipping && quote.processingFeeCents > 0 ? <div><dt>Payment processing fee <small>(estimated)</small></dt><dd>{formatCents(quote.processingFeeCents)}</dd></div> : null}
        <div className="co-total"><dt>{waitingForShipping ? "Current total" : "Total"}</dt><dd>{waitingForShipping ? <><strong>{formatCents(quote.subtotalCents)}</strong><small className="co-total-note">Enter your address to add shipping and confirm your final total.</small></> : formatCents(quote.totalCents)}</dd></div>
      </dl>
    </div>
  );
}

function deliveryEstimate(quote: PublicQuote): string {
  const ranges = quote.groups.map((group) => {
    const shippingRange = group.shipping?.daysMin != null && group.shipping.daysMax != null
      ? { min: group.shipping.daysMin, max: group.shipping.daysMax }
      : null;
    const lines = quote.lines.filter((line) => line.brandSlug === group.brandSlug);
    const mins = lines.map((line) => line.fulfillment.shipDaysMin).filter((value): value is number => value != null);
    const maxs = lines.map((line) => line.fulfillment.shipDaysMax).filter((value): value is number => value != null);
    return shippingRange ?? (mins.length && maxs.length ? { min: Math.min(...mins), max: Math.max(...maxs) } : DEFAULT_DELIVERY);
  });
  const min = Math.min(...ranges.map((range) => range.min));
  const max = Math.max(...ranges.map((range) => range.max));
  return transitText(min, max) ?? "7-14 business days";
}
