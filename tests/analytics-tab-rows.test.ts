// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeAudience, buildReturningTrend } from "../lib/analytics-audience";
import { buildWindowStats, inWindow } from "../lib/analytics-metrics";
import { BASE_EVENT_SELECT, DETAIL_FIRST_TABS, detailReadSince, mergeTabRows, TAB_DETAIL_TYPES } from "../lib/analytics-tab-rows";
import { brandPerformance, filterDemand, metadataNumber, productPerformance, retentionSummary, searchOpportunities, sessionsWith, topCounts, unique } from "../lib/analytics-tab-calcs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const BASE_COLUMNS = new Set(BASE_EVENT_SELECT.split(","));
const TYPES = ["page_view", "product_impression", "product_click", "product_view", "category_view", "search", "filter_applied", "sort_changed", "add_to_cart", "add_to_cart_blocked", "cart_checkout_click", "outbound_click_intent", "page_performance", "javascript_error", "unhandled_rejection", "broken_image", "share_product", "save_product"];

function rng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}

/** Every column filled on every row, so a column the base read drops would change a result. */
function makeFixture(seed: number) {
  const random = rng(seed);
  const pick = (items: string[]) => items[Math.floor(random() * items.length)];
  const events = [];
  const clicks = [];
  for (let v = 0; v < 70; v += 1) {
    const id = `anon-${v}`;
    const device = v % 9 === 0 ? { os: "Linux", browser: "Chrome", device: "desktop", width: 1920 } : v % 7 === 0 ? { os: "iOS", browser: "Safari", device: "mobile", width: 390 } : { os: "Windows", browser: "Chrome", device: "desktop", width: 1440 };
    const visits = 1 + Math.floor(random() * 4);
    for (let s = 0; s < visits; s += 1) {
      const session = `${id}-s${s}`;
      const start = NOW - Math.floor(random() * 29.5 * DAY);
      const count = 1 + Math.floor(random() * 14);
      for (let e = 0; e < count; e += 1) {
        const type = e === 0 ? "page_view" : TYPES[Math.floor(random() * TYPES.length)];
        const slug = pick(["peso-skate-1", "corteiz-tee", "trapstar-jacket", "hellstar-hoodie"]);
        events.push({
          event_type: type,
          anonymous_user_id: id,
          session_id: session,
          query: type === "search" ? pick(["hoodie", "tee", "xyz", "cargo"]) : "leftover-query",
          results_count: type === "search" ? Math.floor(random() * 4) : 9,
          product_id: `pid-${slug}`,
          brand_slug: pick(["peso", "corteiz", "trapstar", "hellstar"]),
          street_group: pick(["tops", "bottoms"]),
          street_category: pick(["hoodies", "tees", "pants"]),
          price: 40 + Math.floor(random() * 100),
          path: random() < 0.5 ? `/products/${slug}` : "/catalog",
          referrer: random() < 0.3 ? "https://www.instagram.com/" : null,
          source_component: pick(["catalog_grid", "search", "product_page", "cart"]),
          position: e,
          device_type: device.device,
          browser: device.browser,
          operating_system: device.os,
          screen_width: device.width,
          language: "en-US",
          timezone: "America/New_York",
          landing_path: random() < 0.2 ? "/?igsh=abc" : "/",
          utm_source: random() < 0.15 ? "instagram" : null,
          utm_medium: "social",
          utm_campaign: "fall",
          metadata: { productSlug: slug, productTitle: `Title ${slug}`, sort: pick(["newest", "price"]), brand: pick(["peso", "corteiz"]), category: pick(["hoodies", "tees"]), loadMs: 500 + Math.floor(random() * 4000), subtotal: 50 + Math.floor(random() * 100), reason: "x" },
          created_at: new Date(start + e * 20_000).toISOString(),
        });
      }
      if (random() < 0.3) {
        const slug = pick(["peso-skate-1", "corteiz-tee"]);
        clicks.push({
          product_id: `pid-${slug}`, brand_slug: slug.startsWith("peso") ? "peso" : "corteiz", product_slug: slug, product_title: `Title ${slug}`, product_price: 60 + Math.floor(random() * 50),
          destination_url: `https://example.com/${slug}`, anonymous_user_id: id, session_id: session, source_component: pick(["product_page", "cart", "brand_page"]), source_path: "/x", search_query: "q",
          position: 1, referrer: null, utm_source: null, utm_medium: null, utm_campaign: null, created_at: new Date(start + 5 * 60_000).toISOString(),
        });
      }
    }
  }
  // One runaway browser: hundreds of noise rows in one session, like the Nov 27 incident.
  for (let i = 0; i < 400; i += 1) {
    events.push({ ...events[0], event_type: "unhandled_rejection", anonymous_user_id: "anon-noisy", session_id: "noisy-s0", metadata: { reason: "loop" }, created_at: new Date(NOW - 3 * DAY + i * 1000).toISOString() });
  }
  events.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  clicks.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { events, clicks };
}

/** What the new loader returns: base columns for non-detail types, full rows for detail types. */
function project(events, tab, cap = 50_000) {
  const detail = new Set(TAB_DETAIL_TYPES[tab]);
  const base = events.filter((row) => !detail.has(row.event_type)).slice(0, cap).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => BASE_COLUMNS.has(key))));
  const full = events.filter((row) => detail.has(row.event_type)).slice(0, cap);
  return mergeTabRows(base, full, cap);
}

/** The per-tab figures, composed the way app/admin/analytics/page.tsx composes them. */
function figures(tab, allEvents, allClicks, days) {
  const window = { startMs: NOW - days * DAY, endMs: NOW + 1 };
  const compare = { startMs: window.startMs - days * DAY, endMs: window.startMs };
  const rawEvents = inWindow(allEvents, window.startMs, window.endMs);
  const rawClicks = inWindow(allClicks, window.startMs, window.endMs);
  const audience = analyzeAudience(rawEvents, rawClicks);
  const human = (id) => Boolean(id && audience.likelyHumanIds.has(id));
  const events = rawEvents.filter((e) => human(e.anonymous_user_id));
  const outbound = rawClicks.filter((c) => human(c.anonymous_user_id));
  const out = {
    stats: buildWindowStats(rawEvents, rawClicks),
    compareStats: buildWindowStats(inWindow(allEvents, compare.startMs, compare.endMs), inWindow(allClicks, compare.startMs, compare.endMs)),
    audienceCounts: [audience.recordedVisitors, audience.likelyHumanVisitors, audience.socialVisitors, audience.engagedVisitors, audience.suspectedAutomatedVisitors, audience.unqualifiedBounces],
    sessions: unique(events.map((e) => e.session_id)),
  };
  if (tab === "audience") {
    const everyone = analyzeAudience(allEvents, allClicks);
    out.retention = retentionSummary(allEvents.filter((e) => e.anonymous_user_id && everyone.likelyHumanIds.has(e.anonymous_user_id)));
    out.returning = buildReturningTrend(allEvents, { ...window, hourly: false }, audience.likelyHumanIds, "America/New_York");
  }
  if (tab === "discovery") {
    const searches = events.filter((e) => e.event_type === "search");
    out.discovery = {
      topSearches: topCounts(searches.map((e) => e.query?.toLowerCase().trim()), 12),
      zeroSearches: topCounts(searches.filter((e) => e.results_count === 0).map((e) => e.query?.toLowerCase().trim()), 12),
      topCategories: topCounts(events.filter((e) => e.event_type === "category_view" || e.event_type === "product_view").map((e) => e.street_category ?? e.street_group), 12),
      topComponents: topCounts([...events.map((e) => e.source_component), ...outbound.map((c) => c.source_component)], 12),
      sorts: topCounts(events.filter((e) => e.event_type === "sort_changed").map((e) => (typeof e.metadata?.sort === "string" ? e.metadata.sort : null)), 10),
      filters: filterDemand(events),
      products: productPerformance(events, outbound),
      gaps: searchOpportunities(events),
      searchSessions: sessionsWith(events, (e) => e.event_type === "search"),
      engagedSessions: new Set([...events.filter((e) => ["search", "filter_applied", "product_view"].includes(e.event_type)).map((e) => e.session_id).filter(Boolean)]).size,
    };
  }
  if (tab === "commerce") {
    const adds = events.filter((e) => e.event_type === "add_to_cart");
    const checkout = events.filter((e) => e.event_type === "cart_checkout_click");
    out.commerce = {
      adds: adds.length,
      blocked: events.filter((e) => e.event_type === "add_to_cart_blocked").length,
      checkout: checkout.length,
      addSessions: sessionsWith(events, (e) => e.event_type === "add_to_cart"),
      checkoutSessions: sessionsWith(events, (e) => e.event_type === "cart_checkout_click"),
      subtotal: adds.reduce((sum, e) => sum + (metadataNumber(e, "subtotal") ?? 0), 0),
      checkoutByBrand: topCounts(checkout.map((e) => e.brand_slug), 12),
      addByBrand: topCounts(adds.map((e) => e.brand_slug), 12),
      topBrands: topCounts(outbound.map((c) => c.brand_slug), 12),
    };
  }
  if (tab === "catalog") out.catalog = { products: productPerformance(events, outbound), brands: brandPerformance(events, outbound).map((b) => ({ ...b, sessions: [...b.sessions].sort() })) };
  if (tab === "health") {
    const technical = events.filter((e) => ["javascript_error", "unhandled_rejection", "broken_image", "admin_render_error"].includes(e.event_type));
    const perf = events.filter((e) => e.event_type === "page_performance");
    out.health = {
      technical: technical.length,
      technicalByType: topCounts(technical.map((e) => e.event_type), 10),
      perf: perf.length,
      averageLoad: perf.length ? Math.round(perf.reduce((sum, e) => sum + (metadataNumber(e, "loadMs") ?? 0), 0) / perf.length) : 0,
      slow: perf.filter((e) => (metadataNumber(e, "loadMs") ?? 0) >= 3000).length,
    };
  }
  return out;
}

const TABS = ["audience", "discovery", "commerce", "catalog", "health"];

for (const seed of [1, 2, 3]) {
  for (const days of [7, 30]) {
    for (const tab of TABS) {
      test(`${tab} tab figures identical to the full-row read (seed ${seed}, ${days} days)`, () => {
        const { events, clicks } = makeFixture(seed);
        const merged = project(events, tab);
        assert.equal(merged.truncated, false);
        assert.equal(merged.events.length, events.length, "same set of events");
        assert.deepEqual(figures(tab, merged.events, clicks, days), figures(tab, events, clicks, days));
      });
    }
  }
}

test("the fixture actually exercises noise, qualification and every tab", () => {
  const { events, clicks } = makeFixture(1);
  const week = figures("discovery", events, clicks, 7);
  assert.ok(week.stats.visitors > 5 && week.stats.sessions > 5);
  assert.ok(week.discovery.topSearches.length > 0 && week.discovery.products.length > 0);
  assert.ok(events.some((e) => e.anonymous_user_id === "anon-noisy"));
  assert.ok(figures("commerce", events, clicks, 30).commerce.adds > 0);
  assert.ok(figures("health", events, clicks, 30).health.technical > 300);
});

test("base rows carry only the base columns (no metadata, query or price), detail rows only the tab's types", () => {
  const { events } = makeFixture(1);
  for (const tab of TABS) {
    const detail = new Set(TAB_DETAIL_TYPES[tab]);
    const merged = project(events, tab).events;
    for (const row of merged) {
      if (detail.has(row.event_type)) assert.ok("metadata" in row, `${tab}: ${row.event_type} keeps full columns`);
      else {
        assert.equal("metadata" in row, false, `${tab}: ${row.event_type} is a base row`);
        assert.equal("query" in row, false);
        assert.equal("price" in row, false);
      }
    }
  }
});

test("row-count reduction: heavy columns and noise types leave the tab payloads", () => {
  const { events } = makeFixture(1);
  const bytes = (rows) => JSON.stringify(rows).length;
  const full = bytes(events);
  for (const tab of TABS) assert.ok(bytes(project(events, tab).events) < full * 0.85, `${tab} payload is smaller`);
  // Detail rows are only the tab's own types, so the heavy-column rows shrink a lot.
  const discovery = project(events, "discovery").events.filter((r) => "metadata" in r);
  assert.ok(discovery.length < events.length * 0.6);
  // Audience stays light: the only rows that keep metadata are the rare bag-add and checkout rows the Estimated value reads.
  assert.equal(project(events, "audience").events.filter((r) => "metadata" in r && !["add_to_cart", "cart_checkout_click"].includes(r.event_type)).length, 0);
});

test("a tab's own event types are not crowded out by noise when a read hits the cap", () => {
  const noise = Array.from({ length: 10 }, (_, i) => ({ event_type: "page_view", created_at: new Date(NOW - i * 1000).toISOString() }));
  const views = Array.from({ length: 3 }, (_, i) => ({ event_type: "product_view", metadata: {}, created_at: new Date(NOW - i * 5000).toISOString() }));
  // Old single read with cap 10 would keep only the newest 10 of all 13 rows and lose product_views.
  const merged = mergeTabRows(noise, views, 10);
  assert.equal(merged.truncated, true);
  assert.ok(merged.events.some((r) => r.event_type === "product_view"));
});

test("when a read is capped, coverage is uniform: nothing older than the newer cut-off survives", () => {
  const base = Array.from({ length: 5 }, (_, i) => ({ event_type: "page_view", created_at: new Date(NOW - i * 1000).toISOString() }));
  const detail = Array.from({ length: 3 }, (_, i) => ({ event_type: "search", created_at: new Date(NOW - i * 10_000).toISOString() }));
  const merged = mergeTabRows(base, detail, 5);
  const oldestBase = Date.parse(base[4].created_at);
  assert.equal(merged.truncated, true);
  assert.ok(merged.events.every((r) => Date.parse(r.created_at) >= oldestBase));
  assert.deepEqual(merged.events.map((r) => Date.parse(r.created_at)), [...merged.events].map((r) => Date.parse(r.created_at)).sort((a, b) => b - a));
});

test("every drill-down tab is configured and detail types are real, distinct event names", () => {
  assert.deepEqual(Object.keys(TAB_DETAIL_TYPES).sort(), [...TABS].sort());
  for (const types of Object.values(TAB_DETAIL_TYPES)) assert.equal(new Set(types).size, types.length);
});

test("detailReadSince: uncapped base keeps the requested cut-off; capped base raises it to the base's oldest row", () => {
  const since = new Date(NOW - 30 * DAY).toISOString();
  const base = Array.from({ length: 5 }, (_, i) => ({ created_at: new Date(NOW - i * 1000).toISOString() }));
  assert.equal(detailReadSince(base.slice(0, 4), 5, since), since, "below the cap");
  assert.equal(detailReadSince([], 5, since), since, "no rows");
  assert.equal(detailReadSince(base, 5, since), base[4].created_at, "capped: floor is the oldest base row");
  const old = new Date(NOW - 40 * DAY).toISOString();
  assert.equal(detailReadSince([{ created_at: old }], 1, since), since, "never earlier than the requested cut-off");
});

test("limiting the detail read to the base floor gives exactly the same merged rows and tab figures", () => {
  const { events, clicks } = makeFixture(2);
  for (const tab of TABS) {
    const detailTypes = new Set(TAB_DETAIL_TYPES[tab]);
    for (const cap of [60, 200, 500]) {
      const baseAll = events.filter((r) => !detailTypes.has(r.event_type)).slice(0, cap).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => BASE_COLUMNS.has(key))));
      const detailAll = events.filter((r) => detailTypes.has(r.event_type));
      const sinceIso = new Date(NOW - 31 * DAY).toISOString();
      const floor = detailReadSince(baseAll, cap, sinceIso);
      const wasted = detailAll.slice(0, cap);
      const limited = detailAll.filter((r) => Date.parse(r.created_at) >= Date.parse(floor)).slice(0, cap);
      const a = mergeTabRows(baseAll, wasted, cap);
      const b = mergeTabRows(baseAll, limited, cap);
      assert.deepEqual(b.events, a.events, `${tab} cap ${cap}`);
      assert.equal(b.truncated, a.truncated);
      if (cap === 500) assert.deepEqual(figures(tab, b.events, clicks, 7), figures(tab, a.events, clicks, 7));
    }
  }
});

test("detail-first tabs (health) only name configured tabs, and limiting the base read to the detail floor changes nothing", () => {
  assert.deepEqual(DETAIL_FIRST_TABS, ["health"]);
  for (const tab of DETAIL_FIRST_TABS) assert.ok(tab in TAB_DETAIL_TYPES);
  const { events, clicks } = makeFixture(3);
  const detailTypes = new Set(TAB_DETAIL_TYPES.health);
  for (const cap of [40, 150, 450]) {
    const detail = events.filter((r) => detailTypes.has(r.event_type)).slice(0, cap);
    const baseAll = events.filter((r) => !detailTypes.has(r.event_type)).slice(0, cap).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => BASE_COLUMNS.has(key))));
    const sinceIso = new Date(NOW - 31 * DAY).toISOString();
    const floor = Date.parse(detailReadSince(detail, cap, sinceIso));
    const baseLimited = baseAll.filter((r) => Date.parse(r.created_at) >= floor);
    const a = mergeTabRows(baseAll, detail, cap);
    const b = mergeTabRows(baseLimited, detail, cap);
    assert.deepEqual(b.events, a.events, `cap ${cap}`);
    assert.equal(b.truncated, a.truncated);
    if (cap === 450) assert.deepEqual(figures("health", b.events, clicks, 30), figures("health", a.events, clicks, 30));
  }
});