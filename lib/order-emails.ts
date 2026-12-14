import type { BrandOrderRow, OrderItemRow, OrderRow } from "@/lib/orders";
import { recordOrderEvent } from "@/lib/orders";

/**
 * The emails a buyer gets about an order, kept apart from marketing email. Plain, fast-loading HTML with a
 * text twin. Sending uses Resend over its web API; when no key is set nothing is sent and the order's
 * timeline says so (the admin shows that as "email not sent"), so a missing key never breaks an order.
 */
export type OrderEmailKind = "confirmed" | "shipped" | "delayed" | "cancelled" | "refunded" | "return_received" | "request_received" | "checkout_reminder" | "check_in";

export type OrderEmailContext = {
  order: OrderRow;
  items: OrderItemRow[];
  brandOrders?: BrandOrderRow[];
  siteUrl: string;
  supportEmail: string;
  returnDays: number;
  unsubscribeUrl?: string;
  mailingAddress?: string;
  /** Refund wording: amount in cents. */
  refundCents?: number;
  /** Shipped wording: which brand order shipped. */
  shipped?: BrandOrderRow;
  /** Free text added by the person who sent it (delay reason, cancellation reason). */
  message?: string;
};

export const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const money = (cents: number | null | undefined) => `$${((cents ?? 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function orderLink(ctx: Pick<OrderEmailContext, "order" | "siteUrl">): string {
  const base = `${ctx.siteUrl.replace(/\/$/, "")}/orders/${ctx.order.order_number}`;
  return ctx.order.access_token ? `${base}?t=${encodeURIComponent(ctx.order.access_token)}` : base;
}

function itemRows(items: OrderItemRow[]): string {
  return items.map((item) => {
    const cents = item.street_price_cents ?? Math.round(Number(item.unit_price) * 100);
    const label = [item.title, item.variant_label].filter(Boolean).join(" · ");
    const note = item.customer_note ? `<div style="color:#666;font-size:13px">Your note: ${esc(item.customer_note)}</div>` : "";
    const ship = item.ship_note && /pre-?order|made to order|ships/i.test(item.ship_note) ? `<div style="color:#666;font-size:13px">${esc(item.ship_note)}</div>` : "";
    return `<tr><td style="padding:10px 0;border-bottom:1px solid #eee"><div>${esc(label)}</div><div style="color:#666;font-size:13px">Qty ${item.quantity}</div>${note}${ship}</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(cents * item.quantity)}</td></tr>`;
  }).join("");
}

function totalsRows(order: OrderRow): string {
  const row = (label: string, value: string, bold = false) => `<tr><td style="padding:3px 0;${bold ? "font-weight:700" : "color:#444"}">${label}</td><td style="padding:3px 0;text-align:right;${bold ? "font-weight:700" : ""}">${value}</td></tr>`;
  return [row("Items", money(order.subtotal_cents)), row("Shipping", order.shipping_cents ? money(order.shipping_cents) : "Free"), ...(order.tax_cents ? [row("Tax", money(order.tax_cents))] : []), ...(order.processing_fee_cents ? [row("Payment processing fee (estimated)", money(order.processing_fee_cents))] : []), row("Total", money(order.total_cents), true)].join("");
}

function addressBlock(order: OrderRow): string {
  const a = order.ship_to;
  if (!a) return "";
  const lines = [a.name, a.line1, a.line2, [a.city, a.state, a.postalCode].filter(Boolean).join(", "), a.country].filter(Boolean);
  return lines.map(esc).join("<br>");
}

const SHELL = (title: string, body: string, ctx: OrderEmailContext) => `<!doctype html><html><body style="margin:0;background:#f5f5f3;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111"><div style="max-width:560px;margin:0 auto;padding:28px 18px"><div style="font-size:22px;font-weight:800;letter-spacing:.04em;margin-bottom:18px">STREET</div><div style="background:#fff;border:1px solid #e4e4e0;padding:22px"><h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>${body}</div><p style="color:#777;font-size:12px;margin:16px 4px">Questions? ${ctx.supportEmail ? `Reply to this email or write to <a href="mailto:${esc(ctx.supportEmail)}" style="color:#777">${esc(ctx.supportEmail)}</a>.` : "Reply to this email."} Street · streetdotcom.com</p></div></body></html>`;

const BUTTON = (href: string, label: string) => `<p style="margin:18px 0 6px"><a href="${esc(href)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 18px;font-weight:600">${esc(label)}</a></p>`;

/** Pure: the subject, HTML and text for one email. */
export function renderOrderEmail(kind: OrderEmailKind, ctx: OrderEmailContext): { subject: string; html: string; text: string } {
  const { order } = ctx;
  const number = order.order_number;
  const link = orderLink(ctx);
  const preorderLines = ctx.items.filter((item) => item.fulfillment_type === "preorder" || item.fulfillment_type === "made_to_order");
  const table = `<table style="width:100%;border-collapse:collapse;font-size:15px">${itemRows(ctx.items)}</table><table style="width:100%;border-collapse:collapse;font-size:15px;margin-top:10px">${totalsRows(order)}</table>`;
  const plainItems = ctx.items.map((item) => `- ${item.title}${item.variant_label ? ` (${item.variant_label})` : ""} x${item.quantity}`).join("\n");

  switch (kind) {
    case "confirmed": {
      const subject = `Order ${number} confirmed`;
      const duties = order.ship_to && order.ship_to.country !== "US" ? `<p style="color:#444;font-size:14px">Orders outside the US may have import duties or taxes, paid to the carrier on delivery.</p>` : "";
      const later = preorderLines.length ? `<p style="color:#444;font-size:14px">${preorderLines.length === 1 ? "One item in this order is" : "Some items in this order are"} pre-order or made to order and will ship later. You can cancel any time before it ships.</p>` : "";
      const html = SHELL("Thanks for your order", `<p style="margin:0 0 14px">We have it, and we are getting it ready. Order <strong>${esc(number)}</strong>.</p>${table}<p style="margin:16px 0 4px;font-weight:600">Shipping to</p><p style="margin:0;color:#444;font-size:14px">${addressBlock(order)}</p>${later}${duties}${BUTTON(link, "View your order")}<p style="color:#444;font-size:14px">Returns: ${ctx.returnDays} days for unused items. You cover return shipping.</p>`, ctx);
      return { subject, html, text: `Thanks for your order.\nOrder ${number}\n\n${plainItems}\n\nTotal: ${money(order.total_cents)}\n\nView your order: ${link}\n` };
    }
    case "shipped": {
      const shipped = ctx.shipped;
      const tracking = shipped?.tracking_number ? `<p style="margin:0 0 6px">Tracking: <strong>${esc(shipped.tracking_number)}</strong>${shipped.tracking_carrier ? ` (${esc(shipped.tracking_carrier)})` : ""}</p>${shipped.tracking_url ? BUTTON(shipped.tracking_url, "Track your package") : ""}` : "<p>We will add tracking as soon as the carrier has it.</p>";
      const subject = `Your order ${number} has shipped`;
      const html = SHELL("Your order is on its way", `<p style="margin:0 0 12px">Order <strong>${esc(number)}</strong> has shipped.</p>${tracking}<p style="margin:16px 0 4px;font-weight:600">Shipping to</p><p style="margin:0;color:#444;font-size:14px">${addressBlock(order)}</p>${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `Your order ${number} has shipped.\n${shipped?.tracking_number ? `Tracking: ${shipped.tracking_number}\n${shipped.tracking_url ?? ""}\n` : ""}\nView your order: ${link}\n` };
    }
    case "delayed": {
      const subject = `An update on order ${number}`;
      const html = SHELL("Your order is taking longer", `<p style="margin:0 0 12px">Order <strong>${esc(number)}</strong> is taking longer than we expected.</p>${ctx.message ? `<p style="color:#444">${esc(ctx.message)}</p>` : ""}<p style="color:#444;font-size:14px">You can cancel for a full refund any time before it ships.</p>${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `Order ${number} is taking longer than expected.\n${ctx.message ?? ""}\nView your order: ${link}\n` };
    }
    case "cancelled": {
      const subject = `Order ${number} was cancelled`;
      const html = SHELL("Your order was cancelled", `<p style="margin:0 0 12px">Order <strong>${esc(number)}</strong> was cancelled.${ctx.refundCents ? ` We are refunding ${money(ctx.refundCents)} to your original payment method. It usually shows up within 5 to 10 days.` : ""}</p>${ctx.message ? `<p style="color:#444">${esc(ctx.message)}</p>` : ""}${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `Order ${number} was cancelled.${ctx.refundCents ? ` Refund: ${money(ctx.refundCents)}.` : ""}\n${ctx.message ?? ""}\n${link}\n` };
    }
    case "refunded": {
      const subject = `Refund for order ${number}`;
      const html = SHELL("Your refund is on the way", `<p style="margin:0 0 12px">We refunded <strong>${money(ctx.refundCents)}</strong> for order <strong>${esc(number)}</strong>. It usually shows up within 5 to 10 days.</p>${ctx.message ? `<p style="color:#444">${esc(ctx.message)}</p>` : ""}${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `We refunded ${money(ctx.refundCents)} for order ${number}.\n${ctx.message ?? ""}\n${link}\n` };
    }
    case "return_received": {
      const subject = `We got your return for ${number}`;
      const html = SHELL("We got your return", `<p style="margin:0 0 12px">Your return for order <strong>${esc(number)}</strong> has been received and checked.${ctx.refundCents ? ` We refunded ${money(ctx.refundCents)}.` : ""}</p>${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `We received your return for ${number}.${ctx.refundCents ? ` Refund: ${money(ctx.refundCents)}.` : ""}\n${link}\n` };
    }
    case "checkout_reminder": {
      const subject = "You left something in your cart";
      const cart = `${ctx.siteUrl.replace(/\/$/, "")}/cart`;
      const html = SHELL("Still want these?", `<p style="margin:0 0 12px">If you still want these items, you can return to your cart.</p><table style="width:100%;border-collapse:collapse;font-size:15px">${itemRows(ctx.items)}</table>${BUTTON(cart, "Back to your cart")}<p style="color:#666;font-size:13px">This is the only reminder we will send about it.</p>`, ctx);
      return { subject, html, text: `If you still want these items, you can return to your cart.\n\n${plainItems}\n\nBack to your cart: ${cart}\n\nThis is the only reminder we will send about it.\n` };
    }
    case "check_in": {
      const subject = `How is your order ${number}?`;
      const html = SHELL("How did it go?", `<p style="margin:0 0 12px">Order <strong>${esc(number)}</strong> has shipped. How are things going?</p><p style="color:#444">If anything is wrong, like the wrong size, a damaged item or a missing one, reply to this email and we will sort it out.</p><p style="color:#444;font-size:14px">Returns: ${ctx.returnDays} days for unused items. You cover return shipping.</p>${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `Order ${number} has shipped. How are things going?\nIf anything is wrong, reply to this email and we will sort it out.\nReturns: ${ctx.returnDays} days for unused items. You cover return shipping.\n${link}\n` };
    }
    case "request_received": {
      const subject = `We got your request for ${number}`;
      const html = SHELL("We got your request", `<p style="margin:0 0 12px">We received your request about order <strong>${esc(number)}</strong> and will reply by email, usually within one business day.</p>${BUTTON(link, "View your order")}`, ctx);
      return { subject, html, text: `We received your request about order ${number}. We will reply by email, usually within one business day.\n${link}\n` };
    }
  }
}

export type SendEmailInput = { to: string; subject: string; html: string; text: string; replyTo?: string; unsubscribeUrl?: string; idempotencyKey?: string; tags?: Array<{ name: string; value: string }> };
export type SendEmailResult = { sent: true; id: string | null } | { sent: false; reason: "not_configured" | "failed"; detail?: string };

export function orderEmailFrom(): string {
  return process.env.ORDER_EMAILS_FROM?.trim() || "Street <orders@streetdotcom.com>";
}

/** Sends one email through Resend. Never throws: a failed email must not undo an order. */
export async function sendEmail(input: SendEmailInput, fetchImpl: typeof fetch = fetch): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { sent: false, reason: "not_configured" };
  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}) },
      body: JSON.stringify({ from: orderEmailFrom(), to: [input.to], subject: input.subject, html: input.html, text: input.text, ...(input.replyTo ? { reply_to: input.replyTo } : {}), ...(input.unsubscribeUrl ? { headers: { "List-Unsubscribe": "<" + input.unsubscribeUrl + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}), ...(input.tags ? { tags: input.tags } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await response.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!response.ok) return { sent: false, reason: "failed", detail: json?.message ?? `Resend returned ${response.status}` };
    return { sent: true, id: json?.id ?? null };
  } catch (error) {
    return { sent: false, reason: "failed", detail: error instanceof Error ? error.message : "send failed" };
  }
}

/** Renders and sends an order email, then writes the result on the order's timeline. */
export async function sendOrderEmail(kind: OrderEmailKind, ctx: OrderEmailContext, options: { idempotencyKey?: string; fetchImpl?: typeof fetch } = {}): Promise<SendEmailResult> {
  const rendered = renderOrderEmail(kind, ctx);
  const followup = kind === "checkout_reminder" || kind === "check_in";
  if (followup) {
    if (!ctx.unsubscribeUrl || !ctx.mailingAddress || ctx.order.is_test || !ctx.order.stripe_livemode) {
      return { sent: false, reason: "not_configured" };
    }
    const footer = '<p>' + esc(ctx.mailingAddress) + ' &middot; <a href="' + esc(ctx.unsubscribeUrl) + '">Unsubscribe</a></p>';
    rendered.html = rendered.html.replace("</body>", () => footer + "</body>");
    rendered.text += "\n" + ctx.mailingAddress + "\nUnsubscribe: " + ctx.unsubscribeUrl + "\n";
  }
  const result = await sendEmail({
    unsubscribeUrl: followup ? ctx.unsubscribeUrl : undefined,
    to: ctx.order.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    replyTo: ctx.supportEmail || undefined,
    idempotencyKey: options.idempotencyKey ?? `order-${ctx.order.id}-${kind}`,
    tags: [{ name: "type", value: `order_${kind}` }],
  }, options.fetchImpl);
  await recordOrderEvent(ctx.order.id, result.sent ? "email_sent" : "email_not_sent", { kind, to: ctx.order.email, ...(result.sent ? { id: result.id } : { reason: result.reason, detail: result.detail }) });
  return result;
}

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
