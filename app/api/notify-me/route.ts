import { clean, clientIp, rateLimited } from "@/lib/email-marketing";
import { parseAlertRequest, saveStockAlert } from "@/lib/stock-alerts";

export const dynamic = "force-dynamic";

/** A shopper asks to be emailed when a sold-out item is available again. */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  // Honeypot: real people never fill this in. Pretend success.
  if (clean(body.website)) return Response.json({ ok: true });
  if (rateLimited(`notify:${clientIp(request)}`)) return Response.json({ ok: false, error: "Too many tries. Wait a minute." }, { status: 429 });

  const parsed = parseAlertRequest(body);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  try {
    await saveStockAlert(parsed.value);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Stock alert could not be saved", error);
    return Response.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
  }
}