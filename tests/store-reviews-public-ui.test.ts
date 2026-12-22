// @ts-nocheck -- node test runner; transpile the real TSX in memory to exercise SSR.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as reviewSort from "../lib/review-sort.ts";
import {can} from "../lib/admin-permissions.ts";
const require=createRequire(import.meta.url);
const source=readFileSync(new URL("../components/store-reviews.tsx",import.meta.url),"utf8");
const transpiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const compiledModule={exports:{}};
new Function("require","module","exports",transpiled)((key)=>key==="@/lib/review-sort"?reviewSort:require(key),compiledModule,compiledModule.exports);
const {StoreRating,StoreReviews}=compiledModule.exports;
const html=(component,props)=>renderToStaticMarkup(React.createElement(component,props));
const empty={reviews:[],review_count:0,average_rating:null,distribution:[0,0,0,0,0]};
const review={id:"isolated-test",display_name:"Fixture only",rating:2,review_text:"<script>fixture only</script> [redacted]",review_date:"2026-01-01",items:[{name:"Test item",quantity:2}],photo_ids:["isolated-photo"]};
const populated={reviews:[review],review_count:1,average_rating:2,distribution:[0,1,0,0,0]};
test("no published reviews or unavailable means no public rating and no accordion",()=>{
 for(const page of [null,empty]){
  assert.equal(html(StoreRating,{page}),"");
  assert.equal(html(StoreReviews,{page,sort:"photos",changeSort:()=>{},hasMore:false,loading:false,failed:true,more:()=>{}}),"");
 }
});
test("real published input renders store attribution, all star values including low ratings, escaped text and same-origin photo",()=>{
 const rating=html(StoreRating,{page:populated});
 assert.match(rating,/Street store rating 2\.0 out of 5 from 1 store reviews, not product reviews/);
 const markup=html(StoreReviews,{page:populated,sort:"photos",changeSort:()=>{},hasMore:false,loading:false,failed:false,more:()=>{}});
 assert.match(markup,/Street store reviews/);
 assert.match(markup,/Sort reviews/);assert.match(markup,/value="photos" selected=""/);
 assert.match(markup,/Newest/);assert.match(markup,/Highest rating/);assert.match(markup,/Lowest rating/);
 assert.match(markup,/Star ratings do not affect this order/);
 assert.match(markup,/Fixture only/);
 assert.match(markup,/2 out of 5 stars/);
 assert.match(markup,/&lt;script&gt;fiction|&lt;script&gt;fixture only/);
 assert.match(markup,/\[redacted\]/);
 assert.doesNotMatch(markup,/<script>/);
 assert.match(markup,/Enlarge review photo 1/);
 assert.doesNotMatch(markup,/\/api\/store-reviews\/photo\//);
 assert.doesNotMatch(markup,/verified buyer|preview sample|demo fixture/i);
});
test("Reviews manager permission is limited to owner and admin",()=>{
 for(const role of ["owner","admin"])assert.equal(can(role,"reviews.manage"),true);
 for(const role of ["editor","marketing","analyst","fulfilment","support"])assert.equal(can(role,"reviews.manage"),false);
});
