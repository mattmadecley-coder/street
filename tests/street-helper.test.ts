// @ts-nocheck
import {test} from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { backupPath } from "../lib/image-backup.ts";
import { catalogImageCandidates } from "../lib/catalog-image.ts";

test("image fallback is last, versioned, and limited to approved Shopify file formats", () => {
  const url = "https://cdn.shopify.com/s/files/1/fixture.png?v=1";
  assert.notEqual(backupPath(url),backupPath(url.replace("v=1","v=2")));
  assert.equal(backupPath(url + "&signature=abc"),null);
  assert.equal(backupPath(url.replace("cdn.shopify.com","example.com")),null);
  const old = process.env.NEXT_PUBLIC_STREET_IMAGE_BACKUP_URL;
  try {
    process.env.NEXT_PUBLIC_STREET_IMAGE_BACKUP_URL="https://images.example.com";
    assert.equal(catalogImageCandidates(url,300).at(-1),"https://images.example.com/"+backupPath(url));
  } finally {
    if(old === undefined) delete process.env.NEXT_PUBLIC_STREET_IMAGE_BACKUP_URL;
    else process.env.NEXT_PUBLIC_STREET_IMAGE_BACKUP_URL=old;
  }
});

test("shipping helper skips billing, cards, other hosts and existing input", () => {
  const code = readFileSync(new URL("../tools/street-helper/popup.js",import.meta.url),"utf8");
  class Input {
    type = "text";
    constructor(autocomplete,value=""){ this.autocomplete=autocomplete; this.text=value; }
    get value(){ return this.text; }
    set value(text){ this.text=text; }
    getClientRects(){ return [1]; }
    dispatchEvent(){}
  }
  const fields = [new Input("shipping name"), new Input("billing name"),new Input("cc-number"),new Input("shipping postal-code","90210")];
  const origin = "https://brand.example";
  const context = {location:{origin,pathname:"/checkouts/test"},document:{querySelectorAll:()=>fields,getElementById:()=>({})},Event};
  const fill = runInNewContext(code.slice(0,code.indexOf("async function run()"))+"\nfill", context);
  const address={name:"Test Shopper",postalCode:"12345"};
  assert.equal(fill(address,"https://different.example"),0);
  assert.equal(fill(address,origin),1);
  assert.deepEqual(fields.map(f=>f.value),["Test Shopper","","","90210"]);
});
