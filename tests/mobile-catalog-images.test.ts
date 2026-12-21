import assert from "node:assert/strict";
import test from "node:test";
import { catalogImageCandidates, mobileCatalogSrcSet } from "../lib/catalog-image";

test("grid mobile candidates preserve Shopify asset version and pixel widths", () => {
  const source = "https://cdn.shopify.com/s/files/1/shirt.png?v=18";
  const [resized] = catalogImageCandidates(source, 400);
  assert.equal(mobileCatalogSrcSet(source, resized, 400, [256, 400, 640]), [256, 400, 640].map(w => source+"&width="+w+" "+w+"w").join(", "));
  assert.equal(mobileCatalogSrcSet(source, source, 400, [400]), undefined);
  assert.equal(mobileCatalogSrcSet(source, "https://backup.example/file.webp", 400, [400]), undefined);
});

test("never rewrites relative images or unmanaged brand originals", () => {
  for (const source of ["/local.png", "https://brand.example/cdn/shirt.png?width=700"]) {
    assert.equal(mobileCatalogSrcSet(source, source, 400, [256, 400]), undefined);
  }
});
