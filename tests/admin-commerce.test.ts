// @ts-nocheck -- run with `npm test`. Pure form checks for the Store pages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { marginOf, parseBrandSellingForm, parseCountries, parseDollars, parsePriceOverride, parseStoreSettingsForm } from "../lib/admin-commerce.ts";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const goodStore = { markupPct: "20", returnDays: "30", supportEmail: "hello@streetdotcom.com", defaultShipping: "15.00", defaultShippingName: "Standard shipping", checkoutEnabled: "on" };

test("dollar amounts accept cents and a dollar sign and reject anything else", () => {
  assert.equal(parseDollars("12"), 12);
  assert.equal(parseDollars("$1,299.50"), 1299.5);
  assert.equal(parseDollars("12.345"), null);
  assert.equal(parseDollars("-5"), null);
  assert.equal(parseDollars("abc"), null);
  assert.equal(parseDollars(""), null);
});

test("store settings: a good form is read and rounded", () => {
  const result = parseStoreSettingsForm(form({ ...goodStore, markupPct: "22.5%" }));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.value.markupPct, 22.5);
  assert.equal(result.value.defaultShippingCents, 1500);
  assert.equal(result.value.checkoutEnabled, true);
  assert.equal(result.value.testModeBanner, false);
});

test("store settings: bad markup, days, email or shipping stop everything", () => {
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, markupPct: "" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, markupPct: "250" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, markupPct: "-1" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, returnDays: "1.5" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, supportEmail: "not an email" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, defaultShipping: "free" })).ok, false);
  assert.equal(parseStoreSettingsForm(form({ ...goodStore, supportEmail: "" })).ok, true);
});

test("a switched-off checkout box saves as closed", () => {
  const { checkoutEnabled: _drop, ...rest } = goodStore;
  const result = parseStoreSettingsForm(form(rest));
  assert.ok(result.ok);
  if (result.ok) assert.equal(result.value.checkoutEnabled, false);
});

test("countries: empty or worldwide means anywhere, codes are cleaned, nonsense is refused", () => {
  assert.equal(parseCountries(""), null);
  assert.equal(parseCountries("worldwide"), null);
  assert.deepEqual(parseCountries("us, ca  gb;US"), ["US", "CA", "GB"]);
  assert.equal(parseCountries("USA"), "invalid");
  assert.equal(parseCountries("U"), "invalid");
});

test("brand selling rules: empty fields mean the store defaults", () => {
  const result = parseBrandSellingForm(form({ resaleEnabled: "on" }));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.value.markupPct, null);
  assert.equal(result.value.flatRateCents, null);
  assert.equal(result.value.flatRateName, null);
  assert.equal(result.value.shipCountries, null);
  assert.equal(result.value.shipDaysMin, null);
  assert.equal(result.value.resaleEnabled, true);
});

test("brand selling rules: values are read and checked", () => {
  const result = parseBrandSellingForm(form({ markupPct: "35", flatRate: "9.50", flatName: "Tracked", countries: "us ca", shipFrom: "us", daysMin: "5", daysMax: "9", resaleNote: "  Made to order  " }));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.value.markupPct, 35);
  assert.equal(result.value.flatRateCents, 950);
  assert.equal(result.value.flatRateName, "Tracked");
  assert.deepEqual(result.value.shipCountries, ["US", "CA"]);
  assert.equal(result.value.shipFromCountry, "US");
  assert.equal(result.value.shipDaysMin, 5);
  assert.equal(result.value.shipDaysMax, 9);
  assert.equal(result.value.resaleNote, "Made to order");
  assert.equal(result.value.resaleEnabled, false);
});

test("brand selling rules: a name without a rate is dropped, and one delivery day fills both ends", () => {
  const result = parseBrandSellingForm(form({ flatName: "Tracked", daysMin: "7" }));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.value.flatRateName, null);
  assert.equal(result.value.shipDaysMax, 7);
});

test("brand selling rules: bad numbers are refused", () => {
  assert.equal(parseBrandSellingForm(form({ markupPct: "300" })).ok, false);
  assert.equal(parseBrandSellingForm(form({ flatRate: "cheap" })).ok, false);
  assert.equal(parseBrandSellingForm(form({ countries: "United States" })).ok, false);
  assert.equal(parseBrandSellingForm(form({ shipFrom: "USA" })).ok, false);
  assert.equal(parseBrandSellingForm(form({ daysMin: "9", daysMax: "5" })).ok, false);
  assert.equal(parseBrandSellingForm(form({ daysMin: "0" })).ok, false);
});

test("a per-item price is empty (clear), a positive amount, or refused", () => {
  assert.deepEqual(parsePriceOverride(""), { ok: true, value: null });
  assert.deepEqual(parsePriceOverride("$129"), { ok: true, value: 129 });
  assert.equal(parsePriceOverride("0").ok, false);
  assert.equal(parsePriceOverride("12.999").ok, false);
  assert.equal(parsePriceOverride("999999999").ok, false);
});

test("margin is Street price less brand price, and a share of the Street price", () => {
  assert.deepEqual(marginOf(120, 100), { dollars: 20, pct: 16.7 });
  assert.deepEqual(marginOf(0, 0), { dollars: 0, pct: 0 });
  assert.deepEqual(marginOf(90, 100), { dollars: -10, pct: -11.1 });
});
