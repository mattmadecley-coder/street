// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeCart, validCart } from "../lib/cart-sync.ts";

const a = { key: "a:default", productId: "a", slug: "brand--a", title: "Tee", brandName: "Brand", brandSlug: "brand", image: "", sourceUrl: "", price: 50, quantity: 1 };
const b = { ...a, productId: "b", key: "b:default" };

test("guest merge is repeatable without doubling quantities", () => {
  const remote = [{ ...a, quantity: 2 }, b];
  assert.deepEqual(mergeCart([], [a], remote), remote);
  assert.deepEqual(mergeCart([], [a], [b]), [b, a]);
});
test("a remote quantity change survives a local note edit", () => {
  assert.deepEqual(mergeCart([a], [{ ...a, note: "XL" }], [{ ...a, quantity: 3 }]), [{ ...a, quantity: 3, note: "XL" }]);
});
test("completed checkout removes old lines without dropping new remote additions", () => {
  assert.deepEqual(mergeCart([a], [], [a,b]), [b]);
  assert.deepEqual(mergeCart([a], [a], []), []);
});
test("cart input rejects duplicate keys, malformed lines and invalid quantities", () => {
  assert.ok(validCart([a,b]));
  for (const cart of [[a,a], [null], [{ ...a, key: "other" }], [{ ...a, quantity: 11 }], [{ ...a, note: "x".repeat(301) }], [{ ...a, price: Infinity }]]) assert.equal(validCart(cart), false);
});
