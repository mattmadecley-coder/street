// @ts-nocheck
import test from "node:test";
import assert from "node:assert/strict";
import { taxParams, checkedTax, TaxUnavailable } from "../lib/stripe-tax.ts";
import { shippingDetails } from "../lib/product-shipping-schema.ts";
import { categoryLink, shopCategories } from "../lib/shop-categories.ts";
import { STREET_TAXONOMY } from "../lib/street-taxonomy.ts";

const quote = { lines:[{lineCents:6000,quantity:2}], subtotalCents:6000, shippingCents:500 };
test("tax uses the entire line once, plus shipping, without contact details", () => {
  const form = taxParams(quote,{country:"US", postalCode:"12345",phone:"private",name:"private"},"example");
  assert.equal(form["line_items[0][amount]"],"6000");
  assert.equal(form["line_items[0][quantity]"],"2");
  assert.equal(form["shipping_cost[amount]"],"500");
  assert.equal(form["customer_details[address][postal_code]"],"12345");
  assert.ok(!JSON.stringify(form).includes("private"));
});
test("only consistent sandbox totals can reach payment", () => {
  const result = {id:"taxcalc_fixture",livemode:false, currency:"usd",amount_total:6900,tax_amount_exclusive:400};
  assert.equal(checkedTax(quote,result).cents,400);
  for(const change of [{livemode:true},{currency:"eur"},{amount_total:6500},{tax_amount_exclusive:-1},{id:""}]) {
    assert.throws(()=>checkedTax(quote,{...result,...change}),TaxUnavailable);
  }
});
test("shipping markup excludes missing, disabled and dynamically quoted rates", () => {
  const product = {brandShipping:{cents:0,countries:["CA","CA","GB"]}};
  assert.deepEqual(shippingDetails(product).map(d=>d.shippingDestination.addressCountry),["CA","GB"]);
  assert.equal(shippingDetails(product)[0].shippingRate.value,"0.00");
  assert.equal(shippingDetails({}),undefined);
  assert.equal(shippingDetails({...product,resaleEnabled:false}),undefined);
  assert.equal(shippingDetails({...product,variants:[{externalId:"123"}]}),undefined);
});
test("landing pages link to real catalog categories, with a fallback for others", () => {
  assert.equal(new Set(shopCategories.map(c=>c.slug)).size,shopCategories.length);
  for(const c of shopCategories){
    assert.ok(STREET_TAXONOMY[c.group][c.category]);
    assert.equal(categoryLink(c.group,c.category),"/shop/"+c.slug);
  }
  assert.equal(categoryLink("Other","New"),"/catalog?group=Other&category=New");
});
