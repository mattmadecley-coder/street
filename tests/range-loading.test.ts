// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rangeLoadingMessage, SLOW_RANGE_LOAD_MS, STUCK_RANGE_LOAD_MS } from "../lib/range-loading.ts";

test("loading message names the picked range and escalates when slow", () => {
  assert.equal(rangeLoadingMessage("Last 30 days", 0), "Loading Last 30 days...");
  assert.match(rangeLoadingMessage("Last 30 days", SLOW_RANGE_LOAD_MS), /Larger ranges can take a few seconds/);
  assert.match(rangeLoadingMessage("Last 30 days", STUCK_RANGE_LOAD_MS), /try a shorter range or reload/);
});

const picker = readFileSync(new URL("../components/admin/date-range-picker.tsx", import.meta.url), "utf8");

test("the picker marks the navigation as a transition and shows a busy state", () => {
  assert.match(picker, /useTransition/);
  assert.match(picker, /startTransition\(\(\) => \{\s*router\.push/);
  assert.match(picker, /aria-busy=\{pending\}/);
  assert.match(picker, /role="status"/);
  assert.match(picker, /adm-range-bar/);
});

const page = readFileSync(new URL("../app/admin/analytics/page.tsx", import.meta.url), "utf8");

test("Estimated value is the featured first tile and Intent value is muted", () => {
  const estimated = page.indexOf('"Estimated value (pre-sale)"');
  const visitors = page.indexOf('label="Visitors"');
  assert.ok(estimated > 0 && visitors > 0 && estimated < visitors, "Estimated value comes before Visitors");
  assert.match(page, /<StatTile emphasis=\{liveSales \? "muted" : "primary"\} label=\{liveSales \? "Estimated value \(pre-sale\)" : "Estimated value"\}/);
  assert.match(page, /<StatTile emphasis="muted" label="Intent value/);
});
