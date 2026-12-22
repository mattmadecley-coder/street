// @ts-nocheck -- exercise the real TS route and data layer against a private in-memory RPC stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";
import {NextRequest} from "next/server";
import * as reviewSort from "../lib/review-sort.ts";
import {cleanUuid} from "../lib/admin-input.ts";
const require=createRequire(import.meta.url);

function load(path,bindings){
 const source=readFileSync(new URL(path,import.meta.url),"utf8");
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const compiled={exports:{}};
 new Function("require","module","exports",output)((specifier)=> {
   if(Object.hasOwn(bindings,specifier))return bindings[specifier];
   if(specifier==="next/server")return require(specifier);
   throw Error("Unmapped dependency blocked: "+specifier);
 },compiled,compiled.exports);
 return compiled.exports;
}
const publishedId="00000000-0000-4000-8000-000000000001";
const draftId="00000000-0000-4000-8000-000000000002";
const photoId="00000000-0000-4000-8000-000000000003";
const draftPhotoId="00000000-0000-4000-8000-000000000004";
const jpeg=Buffer.from([255,216,255,217]);
const empty={reviews:[],review_count:0,average_rating:null,distribution:[0,0,0,0,0]};

function routes(rpcs){
 const calls=[];
 const lib=load("../lib/store-reviews.ts",{
  "server-only":{},"@/lib/admin-input":{cleanUuid},"@/lib/review-sort":reviewSort,
  "@/lib/supabase-rest":{supabaseRest:async (path,options)=>{
    assert.equal(options.method,"POST");assert.equal(options.noStore,true);
    calls.push({path,body:options.body});
    if(!Object.hasOwn(rpcs,path))throw Error("RPC not allowed in test "+path);
    return rpcs[path](options.body);
  }}
 });
 return {
  calls,
  list:load("../app/api/store-reviews/route.ts",{"@/lib/store-reviews":lib,"@/lib/review-sort":reviewSort}).GET,
  photo:load("../app/api/store-reviews/photo/[id]/route.ts",{"@/lib/store-reviews":lib}).POST,
  photoGet:load("../app/api/store-reviews/photo/[id]/route.ts",{"@/lib/store-reviews":lib}).GET
 };
}
function request(offset,sort){const params=new URLSearchParams();if(offset!==undefined)params.set("offset",offset);if(sort!==undefined)params.set("sort",sort);return new NextRequest("https://example.invalid/api/store-reviews?"+params)}
function photoRequest(id){return [new Request("https://example.invalid/api/store-reviews/photo/"+id,{method:"POST",headers:{"x-street-review-photo":"1"}}),{params:Promise.resolve({id})}]}
test("public list projects the public fields, preserves critical ratings, strips private and nested fields and uses no-store",async()=>{
 const privateFields={source:"PRIVATE-SOURCE",original_text:"PRIVATE-ORIGINAL",consent_evidence:"PRIVATE-CONSENT",order_evidence:"PRIVATE-ORDER",audit:[{actor:"PRIVATE-ACTOR"}],photo_links:["https://example.invalid/private"]};
 const review={id:publishedId,display_name:"Synthetic test record",rating:1,review_text:"Critical test [redacted]",review_date:"2026-01-01",items:[{name:"Synthetic product",quantity:2,product_id:"PRIVATE-PRODUCT-ID",source:"PRIVATE-ITEM-SOURCE"}],photo_ids:[photoId],...privateFields};
 const api=routes({"rpc/public_store_reviews_sorted":(body)=>{assert.deepEqual(body,{p_limit:20,p_offset:2,p_sort:"photos"});return {reviews:[review],review_count:3,average_rating:1,distribution:[3,0,0,0,0],...privateFields,drafts:[{id:draftId}]}}});
 const response=await api.list(request("2"));
 assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"no-store");
 const data=await response.json();
 assert.deepEqual(data,{reviews:[{id:publishedId,display_name:"Synthetic test record",rating:1,review_text:"Critical test [redacted]",review_date:"2026-01-01",items:[{name:"Synthetic product",quantity:2}],photo_ids:[photoId]}],review_count:3,average_rating:1,distribution:[3,0,0,0,0]});
 assert.equal(api.calls.length,1);
});
test("public empty list is honest and invalid offsets never invoke the RPC",async()=>{
 const api=routes({"rpc/public_store_reviews_sorted":()=>empty});
 let response=await api.list(request());
 assert.deepEqual(await response.json(),empty);assert.equal(response.headers.get("cache-control"),"no-store");
 for(const offset of ["-1","1.5","1e3","100001","1234567","NaN",""]){
  response=await api.list(request(offset));assert.equal(response.status,400,offset);assert.equal(response.headers.get("cache-control"),"no-store",offset);
 }
 assert.equal(api.calls.length,1);
});
test("public list RPC failure is generic and no-store",async()=>{
 const api=routes({"rpc/public_store_reviews_sorted":()=>{throw Error("PRIVATE_INTERNAL_ERROR")}});
 const response=await api.list(request());
 assert.equal(response.status,503);assert.equal(response.headers.get("cache-control"),"no-store");
 assert.deepEqual(await response.json(),{error:"Reviews are temporarily unavailable"});
});
test("public photos use public RPC and private/draft photos are 404, no-store",async()=>{
 const api=routes({"rpc/public_store_review_photo":({p_id})=>p_id===photoId?{mime:"image/jpeg",base64:jpeg.toString("base64")} : null});
 let response=await api.photo(...photoRequest(photoId));
 assert.equal(response.status,200);assert.equal(response.headers.get("content-type"),"image/jpeg");
 assert.equal(response.headers.get("cache-control"),"no-store");assert.equal(response.headers.get("x-content-type-options"),"nosniff");
 assert.equal(response.headers.get("cross-origin-resource-policy"),"same-origin");assert.equal(response.headers.get("content-disposition"),"inline");
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),jpeg);
 response=await api.photo(...photoRequest(draftPhotoId));assert.equal(response.status,404);assert.equal(response.headers.get("cache-control"),"no-store");
 response=await api.photo(...photoRequest("malformed"));assert.equal(response.status,404);assert.equal(response.headers.get("cache-control"),"no-store");
 assert.deepEqual(api.calls.map(c=>c.body),[{p_id:photoId},{p_id:draftPhotoId}]);
});
test("photo lookup failure, unsupported types or empty data fail closed with no-store",async()=>{
 for(const result of [{mime:"image/svg+xml",base64:jpeg.toString("base64")},{mime:"image/png",base64:jpeg.toString("base64")},{mime:"image/jpeg",base64:""},null,Error("PRIVATE_INTERNAL_ERROR")]){
  const api=routes({"rpc/public_store_review_photo":()=>{if(result instanceof Error)throw result;return result}});
  const response=await api.photo(...photoRequest(photoId));assert.equal(response.status,404);assert.equal(response.headers.get("cache-control"),"no-store");assert.equal((await response.arrayBuffer()).byteLength,0);
 }
});

test("optimizer-style GET or headerless POST cannot access review photo bytes, including encoded URL",async()=>{
 const api=routes({"rpc/public_store_review_photo":()=>{throw Error("must not call")}});
 const get=api.photoGet();assert.equal(get.status,405);assert.equal(get.headers.get("cache-control"),"no-store");
 const noHeader=await api.photo(new Request("https://example.invalid/api/store-reviews/photo/"+encodeURIComponent(photoId),{method:"POST"}),{params:Promise.resolve({id:photoId})});assert.equal(noHeader.status,403);assert.equal(noHeader.headers.get("cache-control"),"no-store");assert.equal(api.calls.length,0);
});

test("each explicit sort delegates global pagination to database, invalid choice is rejected without RPC",async()=>{
 const api=routes({"rpc/public_store_reviews_sorted":()=>empty});
 for(const choice of ["photos","newest","highest","lowest"]){const response=await api.list(request("40",choice));assert.equal(response.status,200);assert.deepEqual(await response.json(),empty)}
 assert.deepEqual(api.calls.map(c=>c.body),["photos","newest","highest","lowest"].map(p_sort=>({p_limit:20,p_offset:40,p_sort})));
 for(const bad of ["","rating","high","photos;drop table"]){const response=await api.list(request("0",bad));assert.equal(response.status,400);assert.equal(response.headers.get("cache-control"),"no-store")}assert.equal(api.calls.length,4);
});
