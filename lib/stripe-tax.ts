import { randomUUID } from "node:crypto";
import { stripeGet, stripeMode, stripePost } from "@/lib/stripe-api";
import type { Quote } from "@/lib/checkout-quote";
import type { ShipTo } from "@/lib/orders";

export class TaxUnavailable extends Error {
  constructor() { super("We could not calculate tax. Check your delivery address and try again."); }
}

export async function sandboxTaxReady() {
  if (stripeMode() !== "test" || !/^txcd_\d{8}$/.test(process.env.STREET_PRODUCT_TAX_CODE ?? "")) return false;
  const [settings, registrations] = await Promise.all([
    stripeGet<{ status: string }>("tax/settings"),
    stripeGet<{ data: unknown[] }>("tax/registrations", { status: "active", limit: "1" }),
  ]);
  return settings.status === "active" && registrations.data.length > 0;
}

export function taxParams(quote: Quote, address: ShipTo, code: string) {
  const params: Record<string, string> = { currency: "usd", "customer_details[address_source]": "shipping" };
  const fields = { line1: address.line1, line2: address.line2, city: address.city, state: address.state, postal_code: address.postalCode, country: address.country };
  for (const [field, value] of Object.entries(fields)) if (value) params[`customer_details[address][${field}]`] = value;
  quote.lines.forEach((line, i) => {
    const key = `line_items[${i}]`;
    params[key + "[amount]"] = String(line.lineCents);
    params[key + "[quantity]"] = String(line.quantity);
    params[key + "[reference]"] = String(i + 1);
    params[key + "[tax_behavior]"] = "exclusive";
    params[key + "[tax_code]"] = code;
  });
  if (quote.shippingCents) {
    params["shipping_cost[amount]"] = String(quote.shippingCents);
    params["shipping_cost[tax_behavior]"] = "exclusive";
  }
  return params;
}

type Calculation = { id: string; currency: string; amount_total: number; tax_amount_exclusive: number; livemode: boolean };
export function checkedTax(quote: Quote, result: Calculation) {
  const cents = result.tax_amount_exclusive;
  if (result.livemode !== false || !result.id?.startsWith("taxcalc_") || result.currency !== "usd" ||
      !Number.isSafeInteger(cents) || cents < 0 || result.amount_total !== quote.subtotalCents + quote.shippingCents + cents) throw new TaxUnavailable();
  return { cents, id: result.id };
}

export async function calculateTax(quote: Quote, address: ShipTo) {
  try {
    const code = process.env.STREET_PRODUCT_TAX_CODE;
    if (!code || !(await sandboxTaxReady())) throw new TaxUnavailable();
    const result = await stripePost<Calculation>("tax/calculations", taxParams(quote, address, code), randomUUID());
    return checkedTax(quote, result);
  } catch {
    throw new TaxUnavailable();
  }
}
