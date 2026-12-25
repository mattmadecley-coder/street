"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { sendGAEvent } from "@next/third-parties/google";
import { createErrorEventGate } from "@/lib/error-event-gate";
import { CONSENT_EVENT, trackingAllowedNow } from "@/lib/consent";
import { trackAdPixelEvent } from "@/lib/ad-pixels";
import { isShippingQuoteEvent, shippingQuoteMetadata } from "@/lib/analytics-shipping-quote";

const VISITOR_KEY = "street-visitor-v1";
const SESSION_KEY = "street-session-v1";
const ATTRIBUTION_KEY = "street-attribution-v1";
const DISABLED_KEY = "street-analytics-disabled";
const SESSION_TIMEOUT_MS = 30 * 60_000;

type SessionState = { id: string; startedAt: number; lastActivityAt: number; sequence: number; landingPath: string };
type Attribution = { referrer: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmContent: string | null; utmTerm: string | null; fbclid: string | null };

function randomId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function cookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function readJson<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; }
}

/** Visitors who must be asked are not measured until they say yes. Anyone else is measured once their region is known. */
function consentAllows() {
  try { return trackingAllowedNow(localStorage, Date.now()); } catch { return false; }
}

export function trackingDisabled() {
  if (typeof window === "undefined") return true;
  // Some private-browsing and hardened Safari profiles expose localStorage but
  // throw when it is read. Tracking must fail closed without taking down the
  // page or producing an unhandled effect error in that case.
  try {
    if (localStorage.getItem(DISABLED_KEY) === "true") return true;
  } catch {
    return true;
  }
  if (!consentAllows()) return true;
  if (location.hostname.endsWith(".vercel.app") || location.hostname === "localhost" || location.hostname === "127.0.0.1") return true;
  const ua = navigator.userAgent.toLowerCase();
  return navigator.webdriver || /bot|crawler|spider|headless|lighthouse|pagespeed/.test(ua);
}

function deviceType() {
  const width = window.innerWidth;
  if (width <= 767) return "mobile";
  if (width <= 1024) return "tablet";
  return "desktop";
}

function browserName() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "Edge";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
  if (/Firefox\//.test(ua)) return "Firefox";
  return "Other";
}

function operatingSystem() {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "Windows";
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Other";
}

function compact<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ""));
}

function googleItem(details: Record<string, unknown>) {
  const metadata = details.metadata && typeof details.metadata === "object"
    ? details.metadata as Record<string, unknown>
    : {};

  return compact({
    item_id: details.productId,
    item_name: metadata.productTitle,
    item_brand: details.brandSlug,
    item_category: details.streetGroup,
    item_category2: details.streetCategory,
    price: details.price,
    index: details.position,
    item_list_name: details.sourceComponent,
  });
}

function trackGoogleEvent(eventType: string, details: Record<string, unknown>) {
  // GA4 automatically records page views, including App Router history changes.
  // Keep Supabase as Street's detailed event store and mirror the standard
  // discovery/commerce events into GA4 for acquisition and ecommerce reports.
  if (eventType === "page_view") return;

  const item = googleItem(details);
  const commerce = compact({
    currency: details.price === undefined ? undefined : "USD",
    value: details.price,
    items: Object.keys(item).length ? [item] : undefined,
  });

  if (eventType === "search") {
    sendGAEvent("event", "search", compact({ search_term: details.query }));
    return;
  }
  if (eventType === "product_impression") {
    sendGAEvent("event", "view_item_list", compact({ item_list_name: details.sourceComponent, ...commerce }));
    return;
  }
  if (eventType === "product_click" || eventType === "search_click") {
    sendGAEvent("event", "select_item", compact({ item_list_name: details.sourceComponent, ...commerce }));
    return;
  }
  if (eventType === "product_view") {
    sendGAEvent("event", "view_item", commerce);
    return;
  }
  if (eventType === "add_to_cart") {
    sendGAEvent("event", "add_to_cart", commerce);
    return;
  }
  if (eventType === "cart_checkout_click") {
    const metadata = details.metadata && typeof details.metadata === "object" ? details.metadata as Record<string, unknown> : {};
    sendGAEvent("event", "begin_checkout", compact({
      currency: "USD",
      value: metadata.subtotal,
      item_brand: details.brandSlug,
    }));
    return;
  }
  if (eventType === "checkout_started") {
    sendGAEvent("event", "begin_checkout", compact({ currency: "USD", value: details.price }));
    return;
  }
  if ([
    "checkout_address_completed",
    "checkout_field_progress",
    "checkout_shipping_quoted",
    "checkout_payment_ready",
    "checkout_complete_order_clicked",
    "checkout_submit_clicked",
    "checkout_payment_attempted",
    "checkout_validation_failed",
    "checkout_payment_failed",
  ].includes(eventType)) {
    const metadata = details.metadata && typeof details.metadata === "object" ? details.metadata as Record<string, unknown> : {};
    sendGAEvent("event", eventType, compact({
      currency: "USD",
      value: details.price,
      ready: metadata.ready,
      reason: metadata.reason,
      stage: metadata.stage,
      retry: metadata.retry,
    }));
    return;
  }
  if (eventType === "purchase") {
    const metadata = details.metadata && typeof details.metadata === "object" ? details.metadata as Record<string, unknown> : {};
    // Test orders never reach the real analytics property.
    if (metadata.test) return;
    const lineItems = Array.isArray(metadata.lineItems) ? metadata.lineItems.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
    const items = lineItems.map((item) => compact({
      item_id: item.productId,
      item_name: item.title,
      item_brand: item.brandSlug,
      price: item.unitPrice,
      quantity: item.quantity,
    }));
    sendGAEvent("event", "purchase", compact({ transaction_id: metadata.orderNumber, currency: "USD", value: details.price, shipping: metadata.shipping, items: items.length ? items : undefined }));
    return;
  }
  if (eventType === "outbound_click_intent") {
    sendGAEvent("event", "outbound_click", compact({
      item_id: details.productId,
      item_brand: details.brandSlug,
      source_component: details.sourceComponent,
    }));
    return;
  }
  if (["filter_applied", "sort_changed", "category_view", "add_to_cart_blocked"].includes(eventType)) {
    sendGAEvent("event", eventType, compact({
      item_id: details.productId,
      item_brand: details.brandSlug,
      item_category: details.streetCategory ?? details.streetGroup,
      source_component: details.sourceComponent,
      metadata: details.metadata ? JSON.stringify(details.metadata) : undefined,
    }));
  }
}

export async function trackStreetEvent(eventType: string, details: Record<string, unknown> = {}): Promise<boolean> {
  if (typeof window === "undefined" || trackingDisabled()) return false;
  const shippingMetadata = isShippingQuoteEvent(eventType) ? shippingQuoteMetadata(eventType, details.metadata) : undefined;
  if (shippingMetadata === null) return false;
  const now = Date.now();
  let visitorId = localStorage.getItem(VISITOR_KEY);
  if (!visitorId) {
    visitorId = randomId();
    localStorage.setItem(VISITOR_KEY, visitorId);
  }

  let session = readJson<SessionState>(SESSION_KEY);
  if (!session || now - session.lastActivityAt > SESSION_TIMEOUT_MS) {
    session = { id: randomId(), startedAt: now, lastActivityAt: now, sequence: 0, landingPath: `${location.pathname}${location.search}` };
  }
  session.lastActivityAt = now;
  session.sequence += 1;
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));

  // Do not include attribution, referrers, arbitrary details, or vendor tracking
  // for the operational shipping diagnostics. The existing consent gate above applies.
  if (shippingMetadata !== undefined) {
    cookie("street_visitor_id", visitorId);
    cookie("street_session_id", session.id);
    try {
      await fetch("/api/analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventType, eventId: randomId(), anonymousUserId: visitorId, sessionId: session.id, metadata: shippingMetadata }),
        keepalive: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  const params = new URLSearchParams(location.search);
  let attribution = readJson<Attribution>(ATTRIBUTION_KEY);
  if (!attribution) {
    attribution = {
      referrer: document.referrer || null,
      utmSource: params.get("utm_source"),
      utmMedium: params.get("utm_medium"),
      utmCampaign: params.get("utm_campaign"),
      utmContent: params.get("utm_content"),
      utmTerm: params.get("utm_term"),
      fbclid: params.get("fbclid"),
    };
    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(attribution));
  }

  cookie("street_visitor_id", visitorId);
  cookie("street_session_id", session.id);
  cookie("street_attribution", JSON.stringify(attribution));

  const payload = {
    eventType,
    eventId: randomId(),
    anonymousUserId: visitorId,
    sessionId: session.id,
    eventSequence: session.sequence,
    path: `${location.pathname}${location.search}`,
    referrer: document.referrer || null,
    landingPath: session.landingPath,
    deviceType: deviceType(),
    browser: browserName(),
    operatingSystem: operatingSystem(),
    screenWidth: window.innerWidth,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    utmSource: attribution.utmSource,
    utmMedium: attribution.utmMedium,
    utmCampaign: attribution.utmCampaign,
    utmContent: attribution.utmContent,
    utmTerm: attribution.utmTerm,
    ...details,
    // Keep Facebook's click identifier with the first-party event metadata so
    // attribution survives the landing-page navigation without exposing it as
    // a separate database column.
    metadata: compact({
      ...(details.metadata && typeof details.metadata === "object" ? details.metadata as Record<string, unknown> : {}),
      fbclid: attribution.fbclid,
    }),
  };

  trackGoogleEvent(eventType, details);
  trackAdPixelEvent(eventType, details);

  try {
    await fetch("/api/analytics", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), keepalive: true });
    return true;
  } catch {
    return false;
  }
}

export function AnalyticsTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastPath = useRef("");
  // Bumped when the visitor answers the cookie banner, so measuring can start (or stop) without a reload.
  const [consentTick, setConsentTick] = useState(0);

  useEffect(() => {
    const onChange = () => setConsentTick((tick) => tick + 1);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);

  useEffect(() => {
    const current = `${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;
    if (current === lastPath.current || pathname.startsWith("/admin") || trackingDisabled()) return;
    lastPath.current = current;
    void trackStreetEvent("page_view");

    const product = document.querySelector<HTMLElement>("[data-analytics-product-view]");
    if (product) {
      const details = {
        productId: product.dataset.productId,
        brandSlug: product.dataset.brandSlug,
        streetGroup: product.dataset.streetGroup,
        streetCategory: product.dataset.streetCategory,
        price: product.dataset.price ? Number(product.dataset.price) : undefined,
        sourceComponent: "product_page",
      };
      void trackStreetEvent("product_view", details);
      const sq = searchParams.get("sq");
      if (sq) void trackStreetEvent("search_click", { ...details, query: sq, sourceComponent: "search_results" });
    }
  }, [pathname, searchParams, consentTick]);

  // Measure useful engagement without recording raw cursor paths or keystrokes.
  // A product page emits one bounded summary when it is left/hidden: visible time,
  // scroll depth, and why the summary was flushed. This is enough to answer
  // "what held attention?" without creating a surveillance stream.
  useEffect(() => {
    if (trackingDisabled()) return;
    const product = document.querySelector<HTMLElement>("[data-analytics-product-view]");
    if (!product) return;
    const details = {
      productId: product.dataset.productId,
      brandSlug: product.dataset.brandSlug,
      price: product.dataset.price ? Number(product.dataset.price) : undefined,
      sourceComponent: "product_page",
    };
    let visibleSince: number | null = null;
    let visibleMs = 0;
    let maxScrollDepth = 0;
    let flushed = false;
    const onVisibilityChange = () => { if (document.hidden) flush("hidden"); };
    const now = () => performance.now();
    const updateVisibility = (visible: boolean) => {
      if (visible && visibleSince === null) visibleSince = now();
      if (!visible && visibleSince !== null) {
        visibleMs += Math.max(0, now() - visibleSince);
        visibleSince = null;
      }
    };
    const updateScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      maxScrollDepth = Math.max(maxScrollDepth, max > 0 ? Math.min(1, window.scrollY / max) : 1);
    };
    const flush = (reason: string) => {
      if (flushed) return;
      flushed = true;
      updateVisibility(false);
      if (visibleMs < 500) return;
      void trackStreetEvent("product_engagement", {
        ...details,
        metadata: { visibleMs: Math.round(visibleMs), maxScrollDepth: Number(maxScrollDepth.toFixed(3)), reason },
      });
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => updateVisibility(Boolean(entry?.isIntersecting)), { threshold: 0.25 });
    observer?.observe(product);
    updateScroll();
    window.addEventListener("scroll", updateScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", updateScroll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flush("route_change");
    };
  }, [pathname, searchParams, consentTick]);

  useEffect(() => {
    if (trackingDisabled()) return;
    const hovered = new WeakSet<Element>();
    const handlePointerOver = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-analytics-hover]") : null;
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!target || hovered.has(target) || target.contains(related)) return;
      hovered.add(target);
      void trackStreetEvent("element_hover", {
        sourceComponent: target.dataset.analyticsComponent,
        productId: target.dataset.analyticsProduct,
        brandSlug: target.dataset.analyticsBrand,
        position: target.dataset.analyticsPosition ? Number(target.dataset.analyticsPosition) : undefined,
        metadata: { element: target.dataset.analyticsHover?.slice(0, 80) },
      });
    };
    document.addEventListener("pointerover", handlePointerOver, { passive: true });
    return () => document.removeEventListener("pointerover", handlePointerOver);
  }, [consentTick]);

  useEffect(() => {
    if (trackingDisabled()) return;
    const startedAt = Date.now();
    const sendSessionEnd = (reason: string) => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      if (durationMs < 1000) return;
      void trackStreetEvent("session_end", { sourceComponent: "session", metadata: { durationMs, reason } });
    };
    const onPageHide = () => sendSessionEnd("pagehide");
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [consentTick]);

  useEffect(() => {
    if (trackingDisabled()) return;
    const handleClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-analytics-event]") : null;
      if (!target) return;
      let metadata: Record<string, unknown> = {};
      try { metadata = target.dataset.analyticsMetadata ? JSON.parse(target.dataset.analyticsMetadata) : {}; } catch {}
      void trackStreetEvent(target.dataset.analyticsEvent ?? "click", {
        sourceComponent: target.dataset.analyticsComponent,
        position: target.dataset.analyticsPosition ? Number(target.dataset.analyticsPosition) : undefined,
        productId: target.dataset.analyticsProduct,
        brandSlug: target.dataset.analyticsBrand,
        query: target.dataset.analyticsQuery,
        metadata,
      });
    };
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, [consentTick]);

  useEffect(() => {
    if (trackingDisabled()) return;

    // Each distinct error is reported once per page load, with a small cap per type (audit A12).
    const allowErrorEvent = createErrorEventGate();
    const handleWindowError = (event: ErrorEvent) => {
      if (!allowErrorEvent("javascript_error", `${event.message}|${event.filename}|${event.lineno}`.slice(0, 300))) return;
      void trackStreetEvent("javascript_error", { sourceComponent: "window", metadata: { message: event.message.slice(0, 500), filename: event.filename, line: event.lineno, column: event.colno } });
    };
    const handleUnhandled = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? "Unknown rejection");
      if (!allowErrorEvent("unhandled_rejection", reason.slice(0, 300))) return;
      void trackStreetEvent("unhandled_rejection", { sourceComponent: "window", metadata: { reason: reason.slice(0, 500) } });
    };
    const handleResourceError = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement) {
        if (!allowErrorEvent("broken_image", (target.currentSrc || target.src).slice(0, 300))) return;
        void trackStreetEvent("broken_image", { sourceComponent: "image", metadata: { src: target.currentSrc || target.src, alt: target.alt } });
      }
    };
    const reportPerformance = () => {
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (!navigation) return;
      void trackStreetEvent("page_performance", {
        sourceComponent: "navigation",
        metadata: {
          domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd),
          loadMs: Math.round(navigation.loadEventEnd),
          responseMs: Math.round(navigation.responseEnd - navigation.requestStart),
          transferSize: navigation.transferSize,
        },
      });
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandled);
    document.addEventListener("error", handleResourceError, true);
    if (document.readyState === "complete") window.setTimeout(reportPerformance, 0);
    else window.addEventListener("load", reportPerformance, { once: true });

    return () => {
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener("unhandledrejection", handleUnhandled);
      document.removeEventListener("error", handleResourceError, true);
      window.removeEventListener("load", reportPerformance);
    };
  }, [consentTick]);

  return null;
}
