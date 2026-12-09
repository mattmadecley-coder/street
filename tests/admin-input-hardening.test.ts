// @ts-nocheck -- run with `npm test` (Node's built-in runner).
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as db from "./fakes/supabase-rest.ts";
import { AdminInputError, cleanHttpsUrl, cleanUuid, detectImageType, isCalendarDate, safeFileStem, safeStoragePrefix, uniqueSlug } from "../lib/admin-input.ts";
import { uploadSiteAsset } from "../lib/supabase-storage.ts";
import { createCollection, uniqueCollectionSlug } from "../lib/collections-store.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);
const GIF = bytes(...ascii("GIF89a"), 1, 0);
const WEBP = bytes(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), 0);

// ---------------------------------------------------------------- image signatures

test("detectImageType accepts png, jpeg, gif and webp by their first bytes", () => {
  assert.deepEqual(detectImageType(PNG), { mime: "image/png", ext: "png" });
  assert.deepEqual(detectImageType(JPEG), { mime: "image/jpeg", ext: "jpg" });
  assert.deepEqual(detectImageType(GIF), { mime: "image/gif", ext: "gif" });
  assert.deepEqual(detectImageType(WEBP), { mime: "image/webp", ext: "webp" });
});

test("detectImageType refuses SVG, HTML, scripts, empty and truncated data even when named like an image", () => {
  assert.equal(detectImageType(bytes(...ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))), null);
  assert.equal(detectImageType(bytes(...ascii("<!doctype html><script>alert(1)</script>"))), null);
  assert.equal(detectImageType(bytes(...ascii("GIF89"))), null);
  assert.equal(detectImageType(bytes(0x89, 0x50, 0x4e, 0x47)), null);
  assert.equal(detectImageType(bytes(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE"))), null);
  assert.equal(detectImageType(new Uint8Array(0)), null);
});

// ---------------------------------------------------------------- upload

let calls: Array<{ url: string; init: any }> = [];
const realFetch = globalThis.fetch;
const realEnv = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
beforeEach(() => {
  calls = [];
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  globalThis.fetch = (async (url: string, init: any) => { calls.push({ url: String(url), init }); return new Response("{}", { status: 200 }); }) as any;
  db.__reset();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = realEnv.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = realEnv.key;
});

test("upload: an SVG renamed .png is refused and nothing is sent to storage", async () => {
  const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], "logo.png", { type: "image/png" });
  await assert.rejects(uploadSiteAsset(svg, "brand-logos/acme"), /PNG, JPEG, WebP or GIF/);
  assert.equal(calls.length, 0);
});

test("upload: content type and extension come from the bytes, not from the browser", async () => {
  const lie = new File([PNG], "evil.html", { type: "text/html" });
  const url = await uploadSiteAsset(lie, "brand-logos/acme");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["Content-Type"], "image/png");
  assert.match(calls[0].url, /\/storage\/v1\/object\/site-assets\/brand-logos\/acme\/\d+-evil\.png$/);
  assert.match(url, /\/object\/public\/site-assets\/brand-logos\/acme\/\d+-evil\.png$/);
});

test("upload: a hostile path prefix cannot leave its folder", async () => {
  const file = new File([JPEG], "a.jpg", { type: "image/jpeg" });
  await uploadSiteAsset(file, "brand-logos/../../auth/users?x=1&y=2");
  const path = calls[0].url.split("/object/site-assets/")[1];
  assert.doesNotMatch(path, /\.\.|\?|&|\\/);
  assert.match(path, /^brand-logos\/auth\/users-x-1-y-2\/\d+-a\.jpg$/);
});

test("upload: size limit, empty file and a normal logo still behave as before", async () => {
  await assert.rejects(uploadSiteAsset(new File([], "a.png"), "x"), /No file/);
  await assert.rejects(uploadSiteAsset(new File([new Uint8Array(8 * 1024 * 1024 + 1)], "a.png"), "x"), /8MB/);
  await uploadSiteAsset(new File([WEBP], "Logo (final).WEBP", { type: "image/webp" }), "hero");
  assert.match(calls[0].url, /site-assets\/hero\/\d+-logo-final\.webp$/);
});

test("path helpers", () => {
  assert.equal(safeStoragePrefix("brand-logos/Acme Co"), "brand-logos/acme-co");
  assert.equal(safeStoragePrefix("../.."), "uploads");
  assert.equal(safeStoragePrefix("/abs//path/"), "abs/path");
  assert.equal(safeFileStem("../../etc/passwd.png"), "passwd");
  assert.equal(safeFileStem("....png"), "upload");
});

// ---------------------------------------------------------------- urls

test("cleanHttpsUrl: https only, empty allowed, hostile schemes refused", () => {
  assert.equal(cleanHttpsUrl("", "Logo URL"), "");
  assert.equal(cleanHttpsUrl("  https://cdn.example.com/a.png ", "Logo URL"), "https://cdn.example.com/a.png");
  for (const bad of ["http://example.com/a.png", "javascript:alert(1)", "data:image/svg+xml;base64,AAAA", "//example.com/a.png", "example.com/a.png", "ftp://example.com", "https://user:pw@example.com/a.png", "https://"]) {
    assert.throws(() => cleanHttpsUrl(bad, "Logo URL"), AdminInputError, bad);
  }
  assert.throws(() => cleanHttpsUrl("http://x.com", "Logo URL"), /Logo URL must be a full https/);
});

test("cleanHttpsUrl: hero fields may also point at a file on this site", () => {
  assert.equal(cleanHttpsUrl("/hero.mp4", "Hero video", { allowSiteRelative: true }), "/hero.mp4");
  assert.throws(() => cleanHttpsUrl("/hero.mp4", "Hero video"), AdminInputError);
  assert.throws(() => cleanHttpsUrl("//evil.com/x", "Hero video", { allowSiteRelative: true }), AdminInputError);
  assert.throws(() => cleanHttpsUrl("/\\evil.com", "Hero video", { allowSiteRelative: true }), AdminInputError);
});

// ---------------------------------------------------------------- ids and dates (report actions)

test("cleanUuid refuses anything that could add query filters", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(cleanUuid(id), id);
  assert.equal(cleanUuid(` ${id.toUpperCase()} `), id);
  for (const bad of [`${id}&status=neq.x`, `${id},${id}`, "", "abc", `${id}%26status=neq.x`, "in.(a,b)"]) assert.throws(() => cleanUuid(bad), AdminInputError, bad);
});

test("isCalendarDate accepts real dates only", () => {
  assert.ok(isCalendarDate("2026-12-09"));
  assert.ok(isCalendarDate("2028-02-29"));
  for (const bad of ["2026-02-31", "2026-13-01", "2026-12-09&status=neq.x", "2026-1-9", "", "2026-12-09T00:00"]) assert.equal(isCalendarDate(bad), false, bad);
});

// ---------------------------------------------------------------- collection slugs

test("uniqueSlug", () => {
  assert.equal(uniqueSlug("summer", []), "summer");
  assert.equal(uniqueSlug("summer", ["summer"]), "summer-2");
  assert.equal(uniqueSlug("summer", ["summer", "summer-2", "summer-3"]), "summer-4");
});

test("two collections with the same title get different slugs", async () => {
  db.__table("collections", []);
  const first = await uniqueCollectionSlug("summer-drop");
  await createCollection({ slug: first, title: "Summer Drop" });
  const second = await uniqueCollectionSlug("summer-drop");
  await createCollection({ slug: second, title: "Summer Drop" });
  const third = await uniqueCollectionSlug("summer-drop");
  assert.deepEqual([first, second, third], ["summer-drop", "summer-drop-2", "summer-drop-3"]);
  assert.deepEqual(db.__rows("collections").map((row) => row.slug), ["summer-drop", "summer-drop-2"]);
});

test("a slug that merely starts the same is not a collision", async () => {
  db.__table("collections", [{ slug: "summer-drop-extra" }]);
  assert.equal(await uniqueCollectionSlug("summer-drop"), "summer-drop");
});
