import assert from "node:assert/strict";
import test from "node:test";
import { verifiedCosts, applyVerifiedCosts } from "@/lib/market-cost";
import { catalogMarket } from "@/lib/catalog-market";
import { planCart, finishQuote, type ProductRecord } from "@/lib/checkout-quote";
import { publicQuote } from "@/lib/checkout-public";

const request = [{variantId:"123",quantity:2}];
const item = {variant_id:123,quantity:2,price:25000,original_price:28000,final_price:20000};
test("cart establishes USD unit cost, converting supported foreign currencies", () => {
  const costs = (items: typeof item[], currency="USD") => verifiedCosts({currency,items}, request);
  assert.deepEqual(costs([item]),{"123":28000});
  assert.deepEqual(costs([item],"EUR"),{"123":30052});
  assert.equal(costs([item],""),null);
  assert.equal(costs([{...item,quantity:1}]),null);
  assert.equal(costs([{...item,variant_id:124}]),null);
  assert.equal(costs([item,item]),null);
  assert.equal(costs([{...item,price:0,original_price:0,final_price:0}]),null);
  assert.equal(costs([{...item,price:45.1}]),null);
  assert.equal(verifiedCosts({currency:"USD",items:[{variant_id:123,quantity:2}]},request),null);
});

function fixture(): ProductRecord {
  return {
    id:"sku",title:"Sample",handle:"sample",description:"",tags:[],sourceUrl:"https://example.com/products/sample",
    image:null,price:160,streetPrice:192,stockStatus:"in_stock",active:true,hidden:false,deleted:false,
    stored:{type:null,shipDaysMin:null,shipDaysMax:null,note:null,manual:false},
    brand:{slug:"shop",name:"Shop",storeUrl:"https://example.com",active:true,resaleEnabled:true,shipCountries:null,
      flatRateCents:null,flatRateName:null,shipDaysMin:null,shipDaysMax:null},
    variants:[{externalId:"123",title:"M",price:160,streetPrice:192,streetCompareAtPrice:null,available:true,imageUrl:null}],
  };
}
const cart = [{...request[0],productId:"sku",seenPriceCents:19200}];
test("fresh costs update shopping totals and internal cost, without exposing it to buyers", () => {
  const products=[fixture()];
  const initial=planCart(cart,products,"US");
  assert.ok(applyVerifiedCosts(initial.groups[0],products,{"123":28000},20));
  const quote=finishQuote(planCart(cart,products,"US"),{shop:{name:"Ground",cents:1000,source:"brand_rates",daysMin:null,daysMax:null}},"US");
  assert.equal(quote.lines[0].unitCents,33600);
  assert.equal(quote.groups[0].brandSubtotalCents,56000);
  assert.equal(quote.processingFeeCents,2068);
  assert.equal(quote.totalCents,70268);
  assert.equal(quote.priceIncreases[0].toCents,33600);
  assert.ok(!JSON.stringify(publicQuote(quote)).includes("brandUnitCents"));
});
test("brand markup, manual override, loss prevention and cent rounding", () => {
  const p=fixture();
  const group=planCart(cart,[p],"US").groups[0];
  p.brand.markupPct=12.5;
  assert.ok(applyVerifiedCosts(group,[p],{"123":10004},20));
  assert.equal(p.variants[0].streetPrice,112.55);
  p.priceOverride=300;
  assert.ok(applyVerifiedCosts(group,[p],{"123":28000},20));
  assert.equal(p.variants[0].streetPrice,300);
  assert.equal(applyVerifiedCosts(group,[p],{"123":30001},20),false);
  assert.equal(applyVerifiedCosts(group,[p],{},20),false);
  assert.equal(p.priceOverride,300);
});

test("catalog session keeps the selected US market across pages and rejects currency drift", async () => {
  let currency="USD";
  const market=await catalogMarket("https://brand.example", async (url,init) => {
    assert.equal(init?.redirect,"manual");
    if (String(url).endsWith("/localization")) {
      assert.equal(new URLSearchParams(String(init?.body)).get("country_code"),"US");
      return new Response(null,{status:302,headers:{location:"/en-us/cart","set-cookie":"market=us; Path=/"}});
    }
    assert.match(String(url),/^https:\/\/brand\.example\/en-us\//);
    assert.equal(new Headers(init?.headers).get("cookie"),"market=us");
    return Response.json({currency});
  });
  assert.ok(market);
  await market.read("/products.json?page=2");
  currency="EUR";
  assert.equal(await market.verify(), "EUR");
  currency="GBP";
  await assert.rejects(market.verify(),/supported catalog currency/);
  const canonicalMarket=await catalogMarket("https://brand.example", async (url) => {
    if (String(url).endsWith("/localization")) return new Response(null,{status:302,headers:{location:"https://www.brand.example/en-us/cart"}});
    assert.match(String(url),/^https:\/\/www\.brand\.example\/en-us\//);
    return Response.json({currency:"USD"});
  });
  assert.ok(canonicalMarket);
  assert.equal(await canonicalMarket.verify(), "USD");
  const cookieMarket=await catalogMarket("https://brand.example", async (url) => {
    if (String(url).endsWith("/localization")) return new Response(null,{status:200,headers:{"set-cookie":"localization=US; Path=/en-us"}});
    assert.match(String(url),/^https:\/\/brand\.example\/en-us\//);
    return Response.json({currency:"USD"});
  });
  assert.ok(cookieMarket);
  assert.equal(await cookieMarket.verify(), "USD");
  await assert.rejects(catalogMarket("https://brand.example",async()=>new Response(null,{status:302,headers:{location:"https://other.example/"}})),/different store/);
});

test("checkout refreshes a cached quote and stops below-cost overrides or a foreign cart even with flat shipping", async () => {
  const db = await import("./fakes/supabase-rest");
  const { computeQuote } = await import("@/lib/checkout-data");
  const { DEFAULT_COMMERCE_SETTINGS } = await import("@/lib/commerce-settings");
  const { clearShippingQuoteCache } = await import("@/lib/shipping-quote");
  db.__reset();
  clearShippingQuoteCache();
  const id="11111111-1111-4111-8111-111111111111";
  const row={
    id,handle:"sample",title:"Sample",price:160,street_price:192,stock_status:"in_stock",is_active:true,is_hidden:false,
    brands:{slug:"brand",name:"Brand",store_url:"https://shop.example",is_active:true,ship_flat_rate_cents:1000},
    product_variants:[{external_id:"123",title:"M",price:160,street_price:192,available:true}],
  };
  db.__table("products",[row]);
  const original=globalThis.fetch;
  let cost=28000, currency="USD";
  globalThis.fetch=async url=>{
    const path=new URL(String(url)).pathname;
    if(path==="/localization") return Response.json({});
    if(path==="/cart/add.js") return Response.json({},{headers:{"set-cookie":"cart=fake; Path=/"}});
    if(path==="/cart.js") return Response.json({currency,items:[{variant_id:123,quantity:2,price:cost}]});
    return Response.json({shipping_rates:[{name:"Standard",price:"6.50",currency:"USD"}]});
  };
  const quote=async (freshShipping=false)=>(await computeQuote([{productId:id,variantId:"123",quantity:2}],
    {country:"US",state:"GA",postalCode:"30303"},{settings:{...DEFAULT_COMMERCE_SETTINGS,checkoutEnabled:true,markupPct:20},freshShipping})).quote;
  try {
    assert.equal((await quote()).totalCents,69908);
    cost=30000;
    assert.equal((await quote()).totalCents,69908);
    assert.equal((await quote(true)).totalCents,74851);
    db.__update("products",()=>true,{street_price_override:250});
    assert.equal((await quote()).groups[0].shipping?.cents,1000);
    assert.equal((await quote()).issues.length,0);
    db.__update("products",()=>true,{street_price_override:null});
    currency="GBP";
    assert.equal((await quote(true)).groups[0].shipping?.cents,1000);
    assert.equal((await quote()).issues.length,0);
  } finally {
    globalThis.fetch=original;
    clearShippingQuoteCache();
    db.__reset();
  }
});
