import { createHash } from "node:crypto";
import type { OrderItemRow, OrderRow } from "@/lib/orders";

type MetaConfig = { accessToken: string; datasetId: string; apiVersion: string };
type MetaPurchaseInput = { order: OrderRow; items: OrderItemRow[]; siteUrl: string };

function config(): MetaConfig | null {
  const accessToken = process.env.META_CONVERSIONS_ACCESS_TOKEN?.trim();
  const datasetId = (process.env.META_CONVERSIONS_DATASET_ID || process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
  // Keep this configurable because Meta retires Graph versions on a schedule.
  // v25.0 is the current documented version at the time of this release.
  const apiVersion = (process.env.META_CONVERSIONS_API_VERSION || "v25.0").trim();
  if (!accessToken || !/^\d{8,20}$/.test(datasetId) || !/^v\d+\.\d+$/.test(apiVersion)) return null;
  return { accessToken, datasetId, apiVersion };
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizedEmail(value: string | null | undefined): string | null {
  const email = value?.trim().toLowerCase();
  return email ? hash(email) : null;
}

function normalizedPhone(value: string | null | undefined): string | null {
  const phone = value?.replace(/\D/g, "");
  return phone ? hash(phone) : null;
}

function itemPayload(items: OrderItemRow[]) {
  return items.map((item) => ({
    id: item.product_id || item.product_slug || item.title,
    quantity: Math.max(1, Number(item.quantity) || 1),
    item_price: Number(item.unit_price) || 0,
  }));
}

/** Build the exact Purchase event sent to Meta's Conversions API. Exported for unit tests. */
export function metaPurchaseEvent(input: MetaPurchaseInput) {
  const { order, items, siteUrl } = input;
  const contents = itemPayload(items);
  const eventId = order.order_number;
  return {
    event_name: "Purchase",
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    action_source: "website",
    event_source_url: `${siteUrl.replace(/\/$/, "")}/checkout/success?order=${encodeURIComponent(eventId)}`,
    user_data: {
      em: normalizedEmail(order.email) ? [normalizedEmail(order.email)] : undefined,
      ph: normalizedPhone(order.ship_to?.phone) ? [normalizedPhone(order.ship_to?.phone)] : undefined,
    },
    custom_data: {
      currency: "USD",
      value: Number(((order.total_cents ?? 0) / 100).toFixed(2)),
      order_id: eventId,
      shipping_cost: Number(((order.shipping_cents ?? 0) / 100).toFixed(2)),
      num_items: items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
      content_type: "product",
      content_ids: contents.map((item) => item.id),
      contents,
    },
  };
}

/**
 * Sends one real purchase to Meta. This is deliberately optional: the browser
 * pixel works with only the public pixel ID, while CAPI activates only after a
 * server-side access token is installed. A CAPI outage never blocks payment.
 */
export async function sendMetaPurchase(input: MetaPurchaseInput): Promise<boolean> {
  const settings = config();
  if (!settings || input.order.is_test) return false;

  try {
    const response = await fetch(`https://graph.facebook.com/${settings.apiVersion}/${settings.datasetId}/events?access_token=${encodeURIComponent(settings.accessToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [metaPurchaseEvent(input)] }),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error("Meta Conversions API purchase failed", response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Meta Conversions API purchase request failed", error instanceof Error ? error.message : "unknown error");
    return false;
  }
}

