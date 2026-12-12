import type { OutboundClickRow, SiteEventRow } from "@/lib/analytics";

// Pure per-tab calculations for the Analytics page, moved out of page.tsx so they can be tested against fixtures (audit C1).

export function topCounts(values: Array<string | null | undefined>, limit = 10) {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

export function unique(values: Array<string | null>) {
  return new Set(values.filter((value): value is string => Boolean(value))).size;
}

export function metadataString(event: SiteEventRow, key: string) {
  const value = event.metadata?.[key];
  return typeof value === "string" ? value : null;
}

export function metadataNumber(event: SiteEventRow, key: string) {
  const value = event.metadata?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function productSlug(event: SiteEventRow) {
  const metadataSlug = metadataString(event, "productSlug");
  if (metadataSlug) return metadataSlug;
  const match = event.path?.match(/^\/products\/([^/?]+)/);
  return match?.[1] ?? event.product_id;
}

export function sessionsWith(events: SiteEventRow[], predicate: (event: SiteEventRow) => boolean) {
  return new Set(events.filter(predicate).map((event) => event.session_id).filter(Boolean)).size;
}

export function productPerformance(events: SiteEventRow[], outboundClicks: OutboundClickRow[]) {
  const rows = new Map<string, { title: string; brand: string; impressions: number; clicks: number; views: number; outbound: number; intentValue: number }>();
  const valuedIntent = new Set<string>();

  for (const event of events) {
    if (!["product_impression", "product_click", "product_view"].includes(event.event_type)) continue;
    const key = productSlug(event);
    if (!key) continue;
    const row = rows.get(key) ?? { title: metadataString(event, "productTitle") ?? key, brand: event.brand_slug ?? "Unknown", impressions: 0, clicks: 0, views: 0, outbound: 0, intentValue: 0 };
    if (event.event_type === "product_impression") row.impressions += 1;
    if (event.event_type === "product_click") row.clicks += 1;
    if (event.event_type === "product_view") row.views += 1;
    if (row.title === key) row.title = metadataString(event, "productTitle") ?? row.title;
    rows.set(key, row);
  }

  for (const click of outboundClicks) {
    if (!click.product_slug) continue;
    const row = rows.get(click.product_slug) ?? { title: click.product_title ?? click.product_slug, brand: click.brand_slug, impressions: 0, clicks: 0, views: 0, outbound: 0, intentValue: 0 };
    row.outbound += 1;
    row.title = click.product_title ?? row.title;
    const price = Number(click.product_price ?? 0);
    const intentKey = `${click.session_id ?? click.anonymous_user_id ?? "unknown"}::${click.product_slug}`;
    if (price > 0 && !valuedIntent.has(intentKey)) {
      valuedIntent.add(intentKey);
      row.intentValue += price;
    }
    rows.set(click.product_slug, row);
  }

  return [...rows.entries()]
    .map(([slug, row]) => ({ slug, ...row }))
    .sort((a, b) => b.outbound - a.outbound || b.impressions - a.impressions || b.views - a.views)
    .slice(0, 30);
}

export function brandPerformance(events: SiteEventRow[], outboundClicks: OutboundClickRow[]) {
  const rows = new Map<string, { impressions: number; clicks: number; views: number; outbound: number; sessions: Set<string>; intentValue: number }>();
  const valuedIntent = new Set<string>();

  for (const event of events) {
    if (!event.brand_slug || !["product_impression", "product_click", "product_view"].includes(event.event_type)) continue;
    const row = rows.get(event.brand_slug) ?? { impressions: 0, clicks: 0, views: 0, outbound: 0, sessions: new Set<string>(), intentValue: 0 };
    if (event.event_type === "product_impression") row.impressions += 1;
    if (event.event_type === "product_click") row.clicks += 1;
    if (event.event_type === "product_view") row.views += 1;
    if (event.session_id) row.sessions.add(event.session_id);
    rows.set(event.brand_slug, row);
  }

  for (const click of outboundClicks) {
    const row = rows.get(click.brand_slug) ?? { impressions: 0, clicks: 0, views: 0, outbound: 0, sessions: new Set<string>(), intentValue: 0 };
    row.outbound += 1;
    if (click.session_id) row.sessions.add(click.session_id);
    const price = Number(click.product_price ?? 0);
    const productKey = click.product_slug ?? click.product_id ?? click.destination_url;
    const intentKey = `${click.session_id ?? click.anonymous_user_id ?? "unknown"}::${productKey}`;
    if (price > 0 && !valuedIntent.has(intentKey)) {
      valuedIntent.add(intentKey);
      row.intentValue += price;
    }
    rows.set(click.brand_slug, row);
  }

  return [...rows.entries()]
    .map(([brand, row]) => ({ brand, ...row, uniqueSessions: row.sessions.size }))
    .sort((a, b) => b.outbound - a.outbound || b.views - a.views)
    .slice(0, 30);
}

export function filterDemand(events: SiteEventRow[]) {
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.event_type !== "filter_applied" || !event.metadata) continue;
    for (const [key, value] of Object.entries(event.metadata)) {
      if (typeof value !== "string" && typeof value !== "number") continue;
      const label = `${key}: ${value}`;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
}

export function retentionSummary(events: SiteEventRow[]) {
  const visitors = new Map<string, { sessions: Set<string>; days: Set<string>; first: string; last: string }>();
  for (const event of [...events].reverse()) {
    if (!event.anonymous_user_id) continue;
    const day = event.created_at.slice(0, 10);
    const row = visitors.get(event.anonymous_user_id) ?? { sessions: new Set<string>(), days: new Set<string>(), first: day, last: day };
    if (event.session_id) row.sessions.add(event.session_id);
    row.days.add(day);
    if (day < row.first) row.first = day;
    if (day > row.last) row.last = day;
    visitors.set(event.anonymous_user_id, row);
  }

  let returning = 0;
  let day1 = 0;
  let day7 = 0;
  let day30 = 0;
  const cohorts = new Map<string, { visitors: number; returned: number }>();
  for (const row of visitors.values()) {
    const elapsed = Math.floor((new Date(row.last).getTime() - new Date(row.first).getTime()) / 86400000);
    const didReturn = row.sessions.size > 1 || row.days.size > 1;
    if (didReturn) returning += 1;
    if (elapsed >= 1) day1 += 1;
    if (elapsed >= 7) day7 += 1;
    if (elapsed >= 30) day30 += 1;
    const cohort = cohorts.get(row.first) ?? { visitors: 0, returned: 0 };
    cohort.visitors += 1;
    if (didReturn) cohort.returned += 1;
    cohorts.set(row.first, cohort);
  }

  return {
    total: visitors.size,
    returning,
    day1,
    day7,
    day30,
    cohorts: [...cohorts.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14),
  };
}

export function searchOpportunities(events: SiteEventRow[]) {
  const rows = new Map<string, { searches: number; totalResults: number; zero: number }>();
  for (const event of events) {
    if (event.event_type !== "search" || !event.query) continue;
    const query = event.query.toLowerCase().trim();
    const row = rows.get(query) ?? { searches: 0, totalResults: 0, zero: 0 };
    row.searches += 1;
    row.totalResults += event.results_count ?? 0;
    if (event.results_count === 0) row.zero += 1;
    rows.set(query, row);
  }
  return [...rows.entries()]
    .map(([query, row]) => ({ query, ...row, averageResults: row.searches ? row.totalResults / row.searches : 0 }))
    .filter((row) => row.zero > 0 || row.averageResults <= 5)
    .sort((a, b) => b.searches - a.searches || a.averageResults - b.averageResults)
    .slice(0, 20);
}

/** Distinct people who checked out from the bag: a "Buy this item" outbound click (source "cart") or a per-brand cart_checkout_click event. */
export function bagCheckoutPeople(clicks: Array<{ source_component: string | null; anonymous_user_id: string | null }>, events: Array<{ event_type: string; anonymous_user_id: string | null }>): number {
  const people = new Set<string>();
  for (const click of clicks) if (click.source_component === "cart" && click.anonymous_user_id) people.add(click.anonymous_user_id);
  for (const event of events) if (event.event_type === "cart_checkout_click" && event.anonymous_user_id) people.add(event.anonymous_user_id);
  return people.size;
}
