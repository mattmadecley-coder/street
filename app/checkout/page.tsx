"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useCart } from "@/components/cart-context";
import "./checkout.css";

type Preview = {
  subtotalCents: number; shippingCents: number; hasPreorder: boolean;
  brands: Array<{
    brandName: string; streetSubtotalCents: number;
    shipping: { name: string; priceCents: number; transitDaysMin: number | null; transitDaysMax: number | null };
    lines: Array<{ title: string; variantLabel: string; quantity: number; streetPriceCents: number; fulfillmentType: string; shipNote: string | null }>;
  }>;
};
type ApiError = { code: string; message: string };
type EmbeddedCheckout = { mount: (target: HTMLElement) => void; destroy: () => void };
type StripeJs = (key: string) => { initEmbeddedCheckout: (options: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout> };

const STATES = ["Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming","District of Columbia"];
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function loadStripeJs(): Promise<StripeJs> {
  return new Promise((resolve, reject) => {
    const existing = (window as unknown as { Stripe?: StripeJs }).Stripe;
    if (existing) return resolve(existing);
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v3/";
    script.async = true;
    script.onload = () => resolve((window as unknown as { Stripe: StripeJs }).Stripe);
    script.onerror = () => reject(new Error("Couldn't load the payment form."));
    document.head.appendChild(script);
  });
}

export default function CheckoutPage() {
  const { items } = useCart();
  const [form, setForm] = useState({ email: "", name: "", line1: "", line2: "", city: "", province: "Georgia", zip: "", phone: "" });
  const [step, setStep] = useState<"address" | "review" | "pay">("address");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const payRef = useRef<HTMLDivElement>(null);
  const mounted = useRef<EmbeddedCheckout | null>(null);

  const cartPayload = items.map((item) => ({ brandSlug: item.brandSlug, variantId: item.variantId?.match(/\d+$/)?.[0] ?? "", quantity: item.quantity }));
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function call(extra: Record<string, unknown>) {
    const response = await fetch("/api/checkout/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: cartPayload, email: form.email, address: { name: form.name, line1: form.line1, line2: form.line2, city: form.city, province: form.province, zip: form.zip, phone: form.phone }, ...extra }) });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  }

  async function getShipping() {
    setBusy(true); setErrors([]);
    try {
      const { ok, status, data } = await call({ preview: true });
      if (status === 404) return setErrors(["Checkout on Street isn't available yet."]);
      if (!ok) return setErrors(data.errors ? (data.errors as ApiError[]).map((error) => error.message) : [data.error ?? "Something went wrong. Please try again."]);
      setPreview(data as Preview); setStep("review");
    } finally { setBusy(false); }
  }

  async function startPayment() {
    setBusy(true); setErrors([]);
    try {
      const { ok, data } = await call({ acknowledgedPreorder: acknowledged });
      if (!ok) return setErrors(data.errors ? (data.errors as ApiError[]).map((error) => error.message) : [data.error ?? "We couldn't start checkout. Please try again."]);
      const Stripe = await loadStripeJs();
      const checkout = await Stripe(data.publishableKey).initEmbeddedCheckout({ fetchClientSecret: async () => data.clientSecret as string });
      mounted.current = checkout;
      setStep("pay");
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "We couldn't load the payment form."]);
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (step === "pay" && payRef.current && mounted.current) mounted.current.mount(payRef.current);
    return () => { if (step === "pay") { mounted.current?.destroy(); mounted.current = null; } };
  }, [step]);

  if (!items.length && step !== "pay") return <main className="shell checkout-page"><h1>Checkout</h1><p>Your bag is empty. <Link href="/catalog">Keep shopping →</Link></p></main>;

  const addressReady = Boolean(form.email && form.name && form.line1 && form.city && /^\d{5}(-\d{4})?$/.test(form.zip));
  return (
    <main className="shell checkout-page">
      <h1>Checkout</h1>
      <p className="checkout-muted">US shipping only for now. Street buys your items from each brand and ships them to you.</p>

      {step === "address" ? <>
        <div className="checkout-grid">
          <label className="checkout-field wide">Email<input type="email" value={form.email} onChange={set("email")} autoComplete="email" /></label>
          <label className="checkout-field wide">Full name<input value={form.name} onChange={set("name")} autoComplete="name" /></label>
          <label className="checkout-field wide">Address<input value={form.line1} onChange={set("line1")} autoComplete="address-line1" /></label>
          <label className="checkout-field wide">Apartment, suite, etc. (optional)<input value={form.line2} onChange={set("line2")} autoComplete="address-line2" /></label>
          <label className="checkout-field">City<input value={form.city} onChange={set("city")} autoComplete="address-level2" /></label>
          <label className="checkout-field">State<select value={form.province} onChange={set("province")}>{STATES.map((state) => <option key={state}>{state}</option>)}</select></label>
          <label className="checkout-field">ZIP code<input value={form.zip} onChange={set("zip")} inputMode="numeric" autoComplete="postal-code" /></label>
          <label className="checkout-field">Phone (optional)<input value={form.phone} onChange={set("phone")} autoComplete="tel" /></label>
        </div>
        <div className="checkout-actions"><button type="button" disabled={!addressReady || busy} onClick={() => void getShipping()}>{busy ? "Calculating shipping…" : "Continue to shipping"}</button><Link href="/cart">Back to bag</Link></div>
      </> : null}

      {step === "review" && preview ? <>
        <div className="checkout-summary">
          {preview.brands.map((brand) => <div className="checkout-brand" key={brand.brandName}>
            <h2>{brand.brandName}</h2>
            {brand.lines.map((line, index) => <div key={index}>
              <div className="checkout-row"><span>{line.title}{line.variantLabel ? ` (${line.variantLabel})` : ""} × {line.quantity}</span><span>{money(line.streetPriceCents * line.quantity)}</span></div>
              {line.shipNote ? <div className="checkout-muted">{line.fulfillmentType === "preorder" ? "Pre-order · " : line.fulfillmentType === "made_to_order" ? "Made to order · " : ""}{line.shipNote}</div> : null}
            </div>)}
            <div className="checkout-row"><span>Shipping — {brand.shipping.name}{brand.shipping.transitDaysMin !== null ? ` (about ${brand.shipping.transitDaysMin}${brand.shipping.transitDaysMax !== brand.shipping.transitDaysMin ? `–${brand.shipping.transitDaysMax}` : ""} business days after it ships)` : ""}</span><span>{brand.shipping.priceCents ? money(brand.shipping.priceCents) : "Free"}</span></div>
          </div>)}
          <div className="checkout-row"><span>Subtotal</span><span>{money(preview.subtotalCents)}</span></div>
          <div className="checkout-row"><span>Shipping</span><span>{money(preview.shippingCents)}</span></div>
          <div className="checkout-row checkout-muted"><span>Sales tax</span><span>Calculated at payment</span></div>
          <div className="checkout-row checkout-total"><span>Total before tax</span><span>{money(preview.subtotalCents + preview.shippingCents)}</span></div>
        </div>
        {preview.hasPreorder ? <label className="checkout-row" style={{ marginTop: 14, justifyContent: "flex-start" }}><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>I understand pre-order and made-to-order items ship later than in-stock items.</span></label> : null}
        <div className="checkout-actions"><button type="button" disabled={busy || (preview.hasPreorder && !acknowledged)} onClick={() => void startPayment()}>{busy ? "Loading payment…" : "Continue to payment"}</button><button type="button" className="secondary" onClick={() => setStep("address")}>Edit address</button></div>
      </> : null}

      {step === "pay" ? <div className="checkout-pay" ref={payRef} /> : null}
      {errors.map((message) => <p className="checkout-error" key={message}>{message}</p>)}
    </main>
  );
}
