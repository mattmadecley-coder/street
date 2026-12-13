import { supabaseRest } from "@/lib/supabase-rest";
import { esc, sendEmail, siteUrl } from "@/lib/order-emails";

/**
 * "Notify me when it is back". A shopper leaves an email for a sold-out product (or one size of it).
 * A background job checks the stored stock and sends one email per alert when it is available again.
 */

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z0-9-]{2,}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AlertRequest = { productId: string; variantKey: string; email: string };

export function parseAlertRequest(body: unknown): { ok: true; value: AlertRequest } | { ok: false; error: string } {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 254) return { ok: false, error: "Enter a valid email address." };
  const productId = typeof input.productId === "string" ? input.productId.trim() : "";
  if (!UUID.test(productId)) return { ok: false, error: "We could not find that item." };
  const variant = typeof input.variantId === "string" ? input.variantId.trim() : "";
  if (variant.length > 80) return { ok: false, error: "We could not find that size." };
  return { ok: true, value: { productId, variantKey: variant, email } };
}

export async function saveStockAlert(request: AlertRequest): Promise<void> {
  await supabaseRest("stock_alerts?on_conflict=product_id,variant_key,email", {
    method: "POST",
    body: { product_id: request.productId, variant_key: request.variantKey, email: request.email },
    prefer: "resolution=ignore-duplicates,return=minimal",
    noStore: true,
  });
}

type AlertRow = {
  id: string;
  email: string;
  variant_key: string;
  products: {
    title: string;
    handle: string;
    stock_status: string;
    is_active: boolean;
    is_hidden: boolean;
    deleted_at: string | null;
    brands: { slug: string; name: string } | null;
    product_variants: Array<{ external_id: string; available: boolean }> | null;
  } | null;
};

/** True when what the shopper asked about can be bought again. */
export function isBackInStock(row: Pick<AlertRow, "variant_key" | "products">): boolean {
  const product = row.products;
  if (!product || !product.is_active || product.is_hidden || product.deleted_at) return false;
  if (row.variant_key) return Boolean(product.product_variants?.some((variant) => variant.external_id === row.variant_key && variant.available));
  return product.stock_status === "in_stock";
}

export function renderRestockEmail(input: { title: string; brandName: string; url: string }): { subject: string; html: string; text: string } {
  const subject = `Back in stock: ${input.title}`;
  const text = `${input.title} by ${input.brandName} is back in stock on Street.\n\nGet it before it sells out again: ${input.url}\n\nYou only get this one email. No more alerts for this item.`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#101010;max-width:520px;margin:0 auto;padding:24px"><p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:0 0 12px">Street</p><h1 style="font-size:24px;line-height:1.15;margin:0 0 12px">${esc(input.title)} is back in stock</h1><p style="font-size:15px;line-height:1.5;margin:0 0 20px">${esc(input.brandName)} restocked. Get it before it sells out again.</p><p style="margin:0 0 20px"><a href="${esc(input.url)}" style="display:inline-block;background:#101010;color:#fff;padding:14px 26px;text-decoration:none;font-weight:700">View item</a></p><p style="font-size:12px;color:#666;margin:0">You only get this one email. No more alerts for this item.</p></div>`;
  return { subject, html, text };
}

/** Sends the alerts that are due. Stops after `limit` so one run stays short. Never throws on a bad email. */
export async function processStockAlerts(limit = 40): Promise<{ checked: number; sent: number; waiting: number; notConfigured: boolean }> {
  const rows = await supabaseRest<AlertRow[]>(
    `stock_alerts?notified_at=is.null&select=id,email,variant_key,products(title,handle,stock_status,is_active,is_hidden,deleted_at,brands(slug,name),product_variants(external_id,available))&order=created_at.asc&limit=300`,
    { noStore: true },
  );
  let sent = 0;
  let notConfigured = false;
  for (const row of rows) {
    if (sent >= limit) break;
    if (!isBackInStock(row) || !row.products?.brands) continue;
    const url = `${siteUrl()}/products/${row.products.brands.slug}--${row.products.handle}`;
    const mail = renderRestockEmail({ title: row.products.title, brandName: row.products.brands.name, url });
    const result = await sendEmail({ to: row.email, ...mail, idempotencyKey: `restock-${row.id}`, tags: [{ name: "type", value: "restock" }] });
    if (!result.sent) {
      if (result.reason === "not_configured") { notConfigured = true; break; }
      continue;
    }
    await supabaseRest(`stock_alerts?id=eq.${row.id}`, { method: "PATCH", body: { notified_at: new Date().toISOString() }, prefer: "return=minimal", noStore: true });
    sent += 1;
  }
  return { checked: rows.length, sent, waiting: rows.length - sent, notConfigured };
}
