/**
 * Ad pixels (Meta and TikTok). They load only when an ID is set in the environment AND the visitor's cookie
 * choice allows measuring (the caller, trackStreetEvent, already returns early otherwise). With no ID set, nothing
 * is added to any page.
 *
 *   NEXT_PUBLIC_META_PIXEL_ID    digits, from Meta Events Manager
 *   NEXT_PUBLIC_TIKTOK_PIXEL_ID  letters and digits, from TikTok Events Manager
 */

type Details = Record<string, unknown>;
export type PixelEvent = { name: string; data?: Details; eventId?: string };
export type PixelEvents = { meta?: PixelEvent; tiktok?: PixelEvent };

export function cleanMetaPixelId(value: string | undefined | null): string | null {
  const id = (value ?? "").trim();
  return /^\d{8,20}$/.test(id) ? id : null;
}

export function cleanTikTokPixelId(value: string | undefined | null): string | null {
  const id = (value ?? "").trim();
  return /^[A-Za-z0-9]{10,40}$/.test(id) ? id : null;
}

function compact(value: Details): Details {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ""));
}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** Which pixel events a Street event becomes. Null means "not an ad event". */
export function adEventsFor(eventType: string, details: Details): PixelEvents | null {
  const metadata = details.metadata && typeof details.metadata === "object" ? (details.metadata as Details) : {};
  const productId = text(details.productId);
  const value = number(details.price);
  const metadataValue = number(metadata.subtotal);
  const money = compact({ value, currency: value === undefined ? undefined : "USD" });
  const contents = productId ? [{ id: productId, quantity: 1, ...(value === undefined ? {} : { item_price: value }) }] : undefined;

  switch (eventType) {
    case "page_view":
      return { meta: { name: "PageView" }, tiktok: { name: "__page__" } };
    case "product_view":
      return {
        meta: { name: "ViewContent", data: compact({ content_type: "product", content_ids: productId ? [productId] : undefined, ...money }) },
        tiktok: { name: "ViewContent", data: compact({ content_type: "product", content_id: productId, ...money }) },
      };
    case "add_to_cart":
      return {
        meta: { name: "AddToCart", data: compact({ content_type: "product", content_ids: productId ? [productId] : undefined, contents, ...money }) },
        tiktok: { name: "AddToCart", data: compact({ content_type: "product", content_id: productId, quantity: 1, ...money }) },
      };
    case "checkout_started":
      return {
        meta: { name: "InitiateCheckout", data: compact({ ...money, content_type: "product", num_items: number(metadata.items), entry_point: text(metadata.entryPoint) }) },
        tiktok: { name: "InitiateCheckout", data: compact({ ...money, content_type: "product", quantity: number(metadata.items), entry_point: text(metadata.entryPoint) }) },
      };
    case "buy_now":
      return {
        // Meta's standard checkout event is the optimizable event for a direct
        // purchase intent. Keep the entry point so reporting can distinguish it
        // from a checkout reached through the cart.
        meta: { name: "InitiateCheckout", data: compact({ ...money, content_type: "product", content_ids: productId ? [productId] : undefined, contents, num_items: 1, entry_point: "buy_now" }) },
        tiktok: { name: "InitiateCheckout", data: compact({ ...money, content_type: "product", content_id: productId, quantity: 1, entry_point: "buy_now" }) },
      };
    case "cart_checkout_click": {
      const checkoutValue = metadataValue ?? value;
      const checkoutMoney = compact({ value: checkoutValue, currency: checkoutValue === undefined ? undefined : "USD" });
      return {
        meta: { name: "InitiateCheckout", data: compact({ ...checkoutMoney, content_type: "product", num_items: number(metadata.items), entry_point: "cart" }) },
        tiktok: { name: "InitiateCheckout", data: compact({ ...checkoutMoney, content_type: "product", quantity: number(metadata.items), entry_point: "cart" }) },
      };
    }
    case "purchase": {
      // Test orders never reach an ad account.
      if (metadata.test) return null;
      const orderNumber = text(metadata.orderNumber);
      const items = number(metadata.items);
      const lineItems = Array.isArray(metadata.lineItems) ? metadata.lineItems.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
      const purchaseContents = lineItems.map((item) => ({
        id: text(item.productId),
        quantity: number(item.quantity) ?? 1,
        ...(number(item.unitPrice) === undefined ? {} : { item_price: number(item.unitPrice) }),
      })).filter((item) => item.id);
      const contentIds = purchaseContents.map((item) => item.id);
      return {
        meta: { name: "Purchase", data: compact({ content_type: "product", content_ids: contentIds.length ? contentIds : undefined, contents: purchaseContents.length ? purchaseContents : undefined, num_items: items, shipping: number(metadata.shipping), order_id: orderNumber, ...money }), eventId: orderNumber },
        tiktok: { name: "CompletePayment", data: compact({ content_type: "product", content_ids: contentIds.length ? contentIds : undefined, contents: purchaseContents.length ? purchaseContents : undefined, quantity: items, ...money }), eventId: orderNumber },
      };
    }
    default:
      return null;
  }
}

type AnyFn = (...args: unknown[]) => unknown;
type PixelWindow = Window & { fbq?: AnyFn & { queue?: unknown[]; callMethod?: AnyFn }; _fbq?: unknown; ttq?: Record<string, AnyFn> & { _i?: Record<string, unknown> }; TiktokAnalyticsObject?: string };

let loadedMeta = false;
let loadedTikTok = false;

function loadMeta(w: PixelWindow, id: string) {
  if (loadedMeta) return;
  loadedMeta = true;
  if (!w.fbq) {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else (fbq.queue as unknown[]).push(args);
    } as AnyFn & { queue: unknown[]; callMethod?: AnyFn; push?: unknown; loaded?: boolean; version?: string };
    w.fbq = fbq;
    if (!w._fbq) w._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }
  w.fbq!("init", id);
}

const TIKTOK_METHODS = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie", "holdConsent", "revokeConsent", "grantConsent"];

function loadTikTok(w: PixelWindow, id: string) {
  if (loadedTikTok) return;
  loadedTikTok = true;
  w.TiktokAnalyticsObject = "ttq";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ttq: any = (w.ttq = (w.ttq as any) || []);
  if (ttq._loadedByStreet) return;
  ttq._loadedByStreet = true;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const defer = (target: any, method: string) => {
    target[method] = (...args: unknown[]) => target.push([method, ...args]);
  };
  for (const method of TIKTOK_METHODS) defer(ttq, method);
  ttq._i = ttq._i || {};
  ttq._i[id] = [];
  ttq._i[id]._u = "https://analytics.tiktok.com/i18n/pixel/events.js";
  ttq._t = ttq._t || {};
  ttq._t[id] = Date.now();
  ttq._o = ttq._o || {};
  ttq._o[id] = {};
  const script = document.createElement("script");
  script.type = "text/javascript";
  script.async = true;
  script.src = `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(id)}&lib=ttq`;
  const first = document.getElementsByTagName("script")[0];
  if (first?.parentNode) first.parentNode.insertBefore(script, first);
  else document.head.appendChild(script);
}

/** Send one Street event to the pixels that are set up. Safe to call from anywhere in the browser. */
export function trackAdPixelEvent(eventType: string, details: Details = {}): void {
  if (typeof window === "undefined") return;
  const meta = cleanMetaPixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID);
  const tiktok = cleanTikTokPixelId(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID);
  if (!meta && !tiktok) return;
  const events = adEventsFor(eventType, details);
  if (!events) return;
  const w = window as PixelWindow;
  try {
    if (meta && events.meta) {
      loadMeta(w, meta);
      const options = events.meta.eventId ? { eventID: events.meta.eventId } : undefined;
      if (events.meta.name === "PageView") w.fbq!("track", "PageView");
      else w.fbq!("track", events.meta.name, events.meta.data ?? {}, options);
    }
    if (tiktok && events.tiktok) {
      loadTikTok(w, tiktok);
      if (events.tiktok.name === "__page__") w.ttq!.page();
      else w.ttq!.track(events.tiktok.name, events.tiktok.data ?? {}, events.tiktok.eventId ? { event_id: events.tiktok.eventId } : undefined);
    }
  } catch {
    // An ad pixel must never break the shop.
  }
}
