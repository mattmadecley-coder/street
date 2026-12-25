"""Offline browser fixture for the actual CheckoutClient. Run: python tests/checkout-client-browser.fixture.py.
Requires Python Playwright + local Chromium; never connects to Street, Stripe, or brands.
"""
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Package the installed React runtime and the real source components with a
# tiny CommonJS loader. The only replaced modules are external integrations.
BUNDLE = subprocess.check_output(["node", "-e", r"""
const fs = require('node:fs');
const ts = require('typescript');
const sources = {
  "react": "node_modules/react/cjs/react.development.js",
  "react/jsx-runtime": "node_modules/react/cjs/react-jsx-runtime.development.js",
  "react-dom": "node_modules/react-dom/cjs/react-dom.development.js",
  "react-dom/client": "node_modules/react-dom/cjs/react-dom-client.development.js",
  "scheduler": "node_modules/scheduler/cjs/scheduler.development.js",
  "@/lib/money": "lib/money.ts",
  "@/lib/checkout-destination": "lib/checkout-destination.ts",
  "client": "components/checkout/checkout-client.tsx",
};
const modules = Object.entries(sources).map(([name,path]) => {
  let source = fs.readFileSync(path, "utf8");
  if (/tsx?$/.test(path)) source = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  return JSON.stringify(name) + ": function(module,exports,require,process){\n" + source + "\n}";
});
console.log("const sources={" + modules.join(",") + "};");
"""], cwd=ROOT, text=True, encoding="utf-8")
FIXTURE = '''
const cache = {};
function require(name) {
  if (cache[name]) return cache[name].exports;
  const module = {exports:{}};
  cache[name] = module;
  if (!sources[name]) throw Error("Unexpected module: " + name);
  sources[name](module,module.exports,require,{env:{NODE_ENV:"development"}});
  return module.exports;
}
const React = require("react");
const jsx = React.createElement;
sources["next/link"] = (m) => { m.exports = ({children,...props}) => jsx("a",props,children); };
sources["@/components/catalog-image"] = (m) => { m.exports = {CatalogImage:()=>null}; };
const items=[{productId:"fixture",variantId:"v",quantity:1,price:100}];
sources["@/components/cart-context"] = (m) => { m.exports = {useCart:()=>({items,ready:true})}; };
sources["@stripe/stripe-js/pure"] = (m) => {m.exports = {loadStripe:()=>Promise.resolve({})};};
const fakeStripe = {confirmCardPayment:()=>{throw Error("Live payment prohibited");}};
const fakeElements = {getElement:()=>({})};
sources["@stripe/react-stripe-js"] = (m) => { m.exports = {
  Elements:({children})=>children,
  CardElement:({onChange})=>jsx("input",{"aria-label":"Fixture card complete",type:"checkbox",onChange:(e)=>onChange({complete:e.target.checked})}),
  useStripe:()=>fakeStripe,useElements:()=>fakeElements,
};};
window.fixtureEvents=[];window.fixtureRequests=[];window.fixtureAborts=0;window.fixtureMode="normal";
sources["@/components/analytics-tracker"] = (m) => {m.exports={trackStreetEvent:(type,details)=>{window.fixtureEvents.push({type,details});return Promise.resolve(true);}};};
window.fetch = async (path, options) => {
  if (path !== "/api/checkout/quote") throw Error("Forbidden fixture request: " + path);
  const {destination} = JSON.parse(options.body);
  window.fixtureRequests.push(destination);
  if (destination.postalCode && window.fixtureMode === "hold") {
    return new Promise((resolve,reject)=>{
      options.signal.addEventListener("abort",()=>{window.fixtureAborts++;reject(new DOMException("aborted","AbortError"));},{once:true});
    });
  }
  const eligible=window.fixtureCountries.includes(destination.country);
  const shipping=eligible&&destination.postalCode ? {name:"Standard",cents:800,daysMin:7,daysMax:14}:null;
  const line={productId:"fixture",variantId:"v",brandSlug:"fixture",brandName:"Fixture",title:"Jacket",variantLabel:"M",quantity:1,lineCents:10000,unitCents:10000,fulfillment:{},maxQuantity:3};
  const quote={
    lines:eligible?[line]:[],groups:eligible?[{brandSlug:"fixture",brandName:"Fixture",shipping,subtotalCents:10000}]:[],
    subtotalCents:eligible?10000:0,shippingCents:shipping?800:0,taxCents:0,processingFeeCents:0,totalCents:eligible?(shipping?10800:10000):0,
    country:destination.country,supportedCountries:window.fixtureCountries,
    issues:!eligible?[{code:"country",message:"Fixture does not ship to your country."}]:shipping?[]:[{code:"shipping",message:"Waiting for address."}],
    priceIncreases:[],hasPreorder:false,dutiesApply:destination.country!=="US",
  };
  return new Response(JSON.stringify({quote,shippingOutcome:shipping?(destination.country==="CA"?"fallback":"quoted"):"not_requested",checkoutOpen:true,returnDays:30,testMode:true,paymentsReady:true}),{headers:{"Content-Type":"application/json"}});
};
require("react-dom/client").createRoot(document.getElementById("checkout")).render(
  jsx(require("client").CheckoutClient,{publishableKey:"synthetic-fixture",initialEmail:""})
);
'''
def html(countries):
    # The page is fully supplied by Playwright. No actual DNS/navigation.
    bundle=BUNDLE.replace("</script", "<\\/script")
    return f'<!doctype html><html><body><div id="checkout"></div><script>window.fixtureCountries={json.dumps(countries)};{bundle}\n{FIXTURE}</script></body></html>'

def mount(browser,countries):
    page=browser.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.route("**/*", lambda route:route.fulfill(status=200,content_type="text/html",body=html(countries)) if route.request.url=="https://checkout.test/checkout" else route.abort())
    page.goto("https://checkout.test/checkout")
    page.locator('select[autocomplete="country"]').wait_for()
    page.wait_for_function("window.fixtureRequests.length === 1")
    assert not errors, errors
    return page,errors

def destination(page,country,region,postal):
    page.locator('select[autocomplete="country"]').select_option(country)
    page.locator('[autocomplete="name"]').fill("Fixture Shopper")
    page.locator('[autocomplete="address-line1"]').fill("Synthetic Test Street")
    # city uses address-level2; apartment uses address-line2
    page.locator('[autocomplete="address-level2"]').fill("Example City")
    page.locator('[autocomplete="address-level1"]').fill(region)
    page.locator('[autocomplete="postal-code"]').fill(postal)
    page.locator('[autocomplete="postal-code"]').blur()

def shipping_results(page):
    return page.evaluate("fixtureEvents.filter(e=>e.type==='checkout_shipping_quote_result').map(e=>e.details.metadata)")

def request_count(page):
    return page.evaluate("fixtureRequests.filter(d=>d.postalCode).length")

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    page,errors=mount(browser,["US","CA"])
    destination(page,"US","GA","303")
    page.wait_for_timeout(700)
    assert request_count(page)==0 and shipping_results(page)==[]
    assert page.locator("#co-postal-error").is_visible()
    assert page.get_by_role("button",name="Complete order").is_disabled()
    assert page.evaluate("fixtureEvents.filter(e=>e.type==='checkout_address_completed').length")==0
    page.locator('[autocomplete="postal-code"]').fill("303031234")
    page.locator('[autocomplete="postal-code"]').blur()
    page.wait_for_function("fixtureEvents.some(e=>e.type==='checkout_shipping_quote_result')")
    assert page.locator('[autocomplete="postal-code"]').input_value()=="30303-1234"
    assert page.evaluate("fixtureRequests.filter(d=>d.postalCode).at(-1).postalCode")== "30303-1234"
    assert shipping_results(page)[0]["outcome"]=="quoted"
    assert set(shipping_results(page)[0])=={"outcome","durationMs"}
    assert page.get_by_role("button",name="Complete order").is_enabled()
    page.locator('select[autocomplete="country"]').select_option("CA")
    assert page.locator(".co-pay").is_disabled()
    assert page.locator('[autocomplete="postal-code"]').input_value()==""
    assert page.locator('[autocomplete="address-level1"]').input_value()==""
    page.locator('[autocomplete="address-level1"]').fill("ON")
    page.locator('[autocomplete="postal-code"]').fill("30303")
    page.locator('[autocomplete="postal-code"]').blur()
    page.wait_for_timeout(500)
    assert request_count(page)==1 and page.locator("#co-postal-error").is_visible()
    page.locator('[autocomplete="postal-code"]').fill("k1a0b1")
    page.locator('[autocomplete="postal-code"]').blur()
    page.wait_for_function("fixtureEvents.filter(e=>e.type==='checkout_shipping_quote_result').length===2")
    assert page.locator('[autocomplete="postal-code"]').input_value()=="K1A 0B1"
    assert shipping_results(page)[-1]["outcome"]=="fallback"
    assert page.locator(".co-pay").is_enabled()
    # Supersede an addressed quote with invalid input; don't mark as failure.
    page.evaluate("window.fixtureMode='hold'")
    page.locator('[autocomplete="postal-code"]').fill("K1A 0B2")
    page.wait_for_function("fixtureRequests.filter(d=>d.postalCode).length===3")
    page.locator('[autocomplete="postal-code"]').fill("K1A")
    page.wait_for_function("fixtureAborts===1")
    assert len(shipping_results(page))==2
    assert page.locator(".co-pay").is_disabled()
    # Shorten only the timeout clock for this synthetic request.
    page.evaluate("const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===25000?100:ms,...args)")
    page.locator('[autocomplete="postal-code"]').fill("K1A 0B3")
    page.wait_for_function("fixtureEvents.filter(e=>e.type==='checkout_shipping_quote_result').length===3")
    assert shipping_results(page)[-1]["outcome"]=="timeout"
    assert page.get_by_text("Shipping is taking longer than expected. Please retry.").is_visible()
    assert page.locator(".co-pay").is_disabled()
    page.evaluate("window.fixtureMode='normal'")
    page.get_by_role("button",name="Retry price and shipping").click()
    page.wait_for_function("fixtureEvents.filter(e=>e.type==='checkout_shipping_quote_result').length===4")
    assert shipping_results(page)[-1]["outcome"]=="fallback"
    assert not errors,errors
    page.close()
    page,errors=mount(browser,["CA"])
    assert page.locator('select[autocomplete="country"]').input_value()==""
    assert page.locator(".co-pay").is_disabled()
    assert page.locator('select[autocomplete="country"] option').all_text_contents()==["Select a country","Canada"]
    destination(page,"CA","ON","K1A0B1")
    page.wait_for_function("fixtureEvents.some(e=>e.type==='checkout_shipping_quote_result')")
    assert shipping_results(page)[0]["outcome"]=="fallback"
    assert page.locator(".co-pay").is_enabled()
    assert not errors,errors
    browser.close()
print("Offline checkout browser fixture passed: invalid ZIP, ZIP+4 normalization, US/CA switching, CA fallback, supersede, timeout/retry, CA-only cart.")
