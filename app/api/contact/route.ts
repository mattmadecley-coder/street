import { NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/email-marketing";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { esc, sendEmail } from "@/lib/order-emails";
import { supportAddress } from "@/lib/store-info";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

/** The contact form: forwards the message to the support inbox, with the shopper's address as Reply-To. */
export async function POST(request: Request) {
  if (rateLimited(`contact:${clientIp(request)}`, 5, 60 * 60_000)) {
    return NextResponse.json({ error: "Too many messages. Please try again later." }, { status: 429 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  // Hidden field only bots fill in. Pretend it worked.
  if (typeof body.website === "string" && body.website.trim()) return NextResponse.json({ ok: true });

  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 200) : "";
  const order = typeof body.order === "string" ? body.order.trim().slice(0, 40) : "";
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 4000) : "";
  if (!EMAIL.test(email)) return NextResponse.json({ error: "Enter a valid email so we can reply." }, { status: 400 });
  if (message.length < 5) return NextResponse.json({ error: "Write a short message." }, { status: 400 });

  const settings = await getCommerceSettings();
  const to = supportAddress(settings);
  const text = [`From: ${name || "(no name)"} <${email}>`, order ? `Order: ${order}` : null, "", message].filter((line) => line !== null).join("\n");
  const result = await sendEmail({
    to,
    subject: `Contact form${order ? ` · ${order}` : ""}: ${name || email}`.replace(/[\r\n]+/g, " ").slice(0, 150),
    html: `<p><strong>${esc(name || "(no name)")}</strong> &lt;${esc(email)}&gt;${order ? `<br>Order: ${esc(order)}` : ""}</p><p style="white-space:pre-wrap">${esc(message)}</p>`,
    text,
    replyTo: email,
  });
  if (!result.sent) {
    return NextResponse.json({ error: `We could not send that right now. Please email us at ${to}.` }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
