// @ts-nocheck
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONSENT_KEY, CONSENT_REGION_KEY, CONSENT_REGION_TTL_MS, consentRequiredFor, needsPrompt, readConsent, readRegion, trackingAllowedNow, writeConsent, writeRegion,
} from "../lib/consent.ts";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

test("EU, UK and Swiss visitors are asked; others are not", () => {
  for (const code of ["DE", "fr", "GB", "CH", "NO", "IE", "ES"]) assert.equal(consentRequiredFor(code), true, code);
  for (const code of ["US", "CA", "AU", "JP", "BR"]) assert.equal(consentRequiredFor(code), false, code);
});

test("an unknown country is asked, so nothing is measured by mistake", () => {
  for (const code of [null, undefined, "", "XX", "T1", "USA", "1"]) assert.equal(consentRequiredFor(code as string | null), true, String(code));
});

test("nothing is measured until the region is known", () => {
  const store = memoryStore();
  assert.equal(trackingAllowedNow(store, 1_000), false);
  assert.equal(needsPrompt(store, 1_000), false);
});

test("a visitor outside the ask list is measured and never prompted", () => {
  const store = memoryStore();
  writeRegion(store, false, 1_000);
  assert.equal(trackingAllowedNow(store, 2_000), true);
  assert.equal(needsPrompt(store, 2_000), false);
});

test("a visitor who must be asked is not measured and is prompted until they answer", () => {
  const store = memoryStore();
  writeRegion(store, true, 1_000);
  assert.equal(trackingAllowedNow(store, 2_000), false);
  assert.equal(needsPrompt(store, 2_000), true);
  writeConsent(store, "granted");
  assert.equal(trackingAllowedNow(store, 2_000), true);
  assert.equal(needsPrompt(store, 2_000), false);
});

test("No thanks beats the region, even for a visitor outside the ask list", () => {
  const store = memoryStore();
  writeRegion(store, false, 1_000);
  writeConsent(store, "denied");
  assert.equal(readConsent(store), "denied");
  assert.equal(trackingAllowedNow(store, 2_000), false);
});

test("a saved region expires after a day and a clock in the future is ignored", () => {
  const store = memoryStore();
  writeRegion(store, false, 1_000);
  assert.equal(readRegion(store, 1_000 + CONSENT_REGION_TTL_MS), "not_required");
  assert.equal(readRegion(store, 1_001 + CONSENT_REGION_TTL_MS), null);
  assert.equal(readRegion(store, 1_000 - 120_000), null);
});

test("garbage in storage counts as unknown", () => {
  const store = memoryStore();
  store.setItem(CONSENT_KEY, "maybe");
  store.setItem(CONSENT_REGION_KEY, "{not json");
  assert.equal(readConsent(store), null);
  assert.equal(readRegion(store, 1_000), null);
  assert.equal(trackingAllowedNow(store, 1_000), false);
});
