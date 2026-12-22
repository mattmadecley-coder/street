// @ts-nocheck -- exercise real server action code against isolated in-memory RPC stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as bulk from "../lib/review-bulk-actions.ts";
const {toggleReviewTarget,selectVisibleReviews,deselectVisibleReviews,validateBulkRequest,runBulkReviewActions}=bulk;
function id(n){return "00000000-0000-4000-8000-"+n.toString(16).padStart(12,"0")}
const target=(n,status="draft")=>({id:id(n),status});
test("row toggle, select all visible, deselect visible preserves cross-page selection and expected status",()=>{
 const first=[target(1),target(2)],next=[target(3,"published"),target(4,"archived")];
 let chosen=toggleReviewTarget([],first[0]);assert.deepEqual(chosen,[first[0]]);
 chosen=selectVisibleReviews(chosen,first);assert.deepEqual(chosen,first);
 chosen=selectVisibleReviews(chosen,next);assert.deepEqual(chosen,[...first,...next]);
 chosen=selectVisibleReviews(chosen,[target(1,"published")]);assert.equal(chosen[0].status,"draft");
 chosen=deselectVisibleReviews(chosen,next);assert.deepEqual(chosen,first);
 chosen=toggleReviewTarget(chosen,first[0]);assert.deepEqual(chosen,[first[1]]);
 assert.deepEqual(deselectVisibleReviews(chosen,first),[]);
});
test("bulk input rejects duplicates, empty or oversized batch, invalid reason, missing publication attestation",()=>{
 assert.throws(()=>validateBulkRequest([target(1),target(1)],"published","Source checked",true),/Duplicate/);
 assert.throws(()=>validateBulkRequest([],"published","Source checked",true),/Select/);
 assert.throws(()=>validateBulkRequest(Array.from({length:101},(_,i)=>target(i+1)),"published","Source checked",true,100),/100/);
 assert.throws(()=>validateBulkRequest([target(1)],"published","Source checked",false),/Confirm/);
 assert.throws(()=>validateBulkRequest([target(1)],"archived","Negative reviews",false),/permitted/);
 assert.throws(()=>validateBulkRequest([target(1)],"draft","privacy:",false),/permitted/);
 assert.deepEqual(validateBulkRequest([target(1)],"draft","privacy: withdrawal",false).targets,[target(1)]);
});
function fixture(authorized=true){
 const records=new Map(Array.from({length:247},(_,i)=>[id(i+1),{status:i===1?"published":i===2?"archived":"draft",consent:i!==4,rating:i%5+1,original:"Isolated review "+(i+1)}]));
 const invocations=[],audit=[],checks=[];
 const source=readFileSync(new URL("../app/admin/reviews/actions.ts",import.meta.url),"utf8");
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const compiled={exports:{}};
 const bindings={
 "next/cache":{revalidatePath(){},revalidateTag(){}},
 "@/lib/admin-guard":{requirePermission:async p=>{checks.push(p);assert.equal(p,"reviews.manage");if(!authorized)throw Error("Unauthorized");return {email:"mock-admin"}},actorOf:()=>({label:"mock-admin"})},
 "@/lib/supabase-rest":{supabaseRest:async(path,opt)=>{
  assert.equal(opt.method,"POST");assert.equal(opt.noStore,true);invocations.push({path,body:opt.body});
  if(path.endsWith("selection")){const {p_status,p_query,p_limit}=opt.body;const rows=Array.from(records,([id,r])=>({id,status:r.status,original:r.original})).filter(r=>(p_status==="all"||r.status===p_status)&&r.original.toLowerCase().includes(p_query.toLowerCase()));return {rows:rows.slice(0,p_limit).map(({id,status})=>({id,status})),matched_count:rows.length,truncated:rows.length>p_limit}}
  if(path.endsWith("bulk_status")){const {p_targets,p_status,p_reason,p_actor,p_attested}=opt.body;assert.equal(p_actor,"mock-admin");assert.ok(p_targets.length<=100);if(p_status==="published")assert.equal(p_attested,true);
   return p_targets.map(t=>{const r=records.get(t.id);if(!r||r.status!==t.status||r.status===p_status)return {id:t.id,outcome:"skipped",message:"Missing or status changed"};if(p_status==="published"&&(r.status!=="draft"||!r.consent))return {id:t.id,outcome:"failed",message:"Not eligible to publish"};audit.push({id:t.id,from:r.status,to:p_status,reason:p_reason});r.status=p_status;return {id:t.id,outcome:"changed",message:"Updated"}});
  }
  throw Error("Unexpected RPC");
 }},
 "@/lib/store-reviews":{},
 "@/lib/review-import-validation":{},
 "@/lib/review-csv-batches":{},
 "@/lib/review-bulk-actions":bulk,
 "@/lib/review-image-normalization":{},
 };
 new Function("require","module","exports",output)((key)=>{if(Object.hasOwn(bindings,key))return bindings[key];throw Error("Unexpected dependency "+key)},compiled,compiled.exports);
 return {actions:compiled.exports,records,invocations,audit,checks};
}
test("server selection snapshots matching IDs/status only and rejects unauthorized use",async()=>{
 const f=fixture();const selection=await f.actions.selectReviewResults("all","Isolated review");
 assert.equal(selection.ok,true);assert.equal(selection.rows.length,247);assert.equal(selection.matched_count,247);
 assert.deepEqual(Object.keys(selection.rows[0]).sort(),["id","status"]);
 assert.equal((await f.actions.selectReviewResults("published","")).rows.length,1);
 const denied=fixture(false);await assert.rejects(denied.actions.selectReviewResults("all",""),/Unauthorized/);await assert.rejects(denied.actions.bulkModerateReviews([target(1)],"published","Source checked",true),/Unauthorized/);assert.equal(denied.invocations.length,0);
});
test("real bulk actions send 247 explicit snapshots in bounded batches, preserve consent and critical ratings, audit, partial failures",async()=>{
 const f=fixture();const selected=(await f.actions.selectReviewResults("all","")).rows;
 const before=f.records.get(id(1)).original;const beforeRating=f.records.get(id(1)).rating;
 // A concurrent change after selection is skipped, not overwritten.
 f.records.get(id(6)).status="archived";
 const progress=[];
 const published=await runBulkReviewActions(selected,"published","Reviewed authentic source and consent",true,f.actions.bulkModerateReviews,(done,total)=>progress.push([done,total]));
 assert.deepEqual(progress,[[100,247],[200,247],[247,247]]);
 assert.equal(published.rows.filter(r=>r.outcome==="changed").length,243);
 assert.equal(published.rows.filter(r=>r.outcome==="skipped").length,2);
 assert.equal(published.rows.filter(r=>r.outcome==="failed").length,2);
 assert.equal(f.records.get(id(5)).status,"draft");assert.equal(f.records.get(id(3)).status,"archived");assert.equal(f.records.get(id(6)).status,"archived");
 assert.equal(f.records.get(id(1)).original,before);assert.equal(f.records.get(id(1)).rating,beforeRating);assert.equal(beforeRating,1);
 const latest=(await f.actions.selectReviewResults("published","")).rows;
 const drafts=await runBulkReviewActions(latest.slice(0,2),"draft","consent withdrawn: test evidence",false,f.actions.bulkModerateReviews);assert.equal(drafts.rows.filter(r=>r.outcome==="changed").length,2);
 const archived=await runBulkReviewActions([target(1)],"archived","privacy: test evidence",false,f.actions.bulkModerateReviews);assert.equal(archived.rows[0].outcome,"changed");
 assert.ok(f.audit.every(a=>a.reason.length>0));assert.ok(f.checks.every(p=>p==="reviews.manage"));
 const beforeCalls=f.invocations.length;const rejected=await f.actions.bulkModerateReviews([target(10)],"published","Source checked",false);assert.equal(rejected.ok,false);assert.equal(f.invocations.length,beforeCalls);
});
test("10,000 explicit targets batch in groups of 100; cancel/interruption does not claim unconfirmed writes",async()=>{
 const targets=Array.from({length:10000},(_,i)=>target(i+1));let calls=0;
 const result=await runBulkReviewActions(targets,"published","Reviewed source",true,async batch=>{calls++;return {ok:true,message:"ok",rows:batch.map(r=>({id:r.id,outcome:"changed",message:"ok"}))}});assert.equal(calls,100);assert.equal(result.rows.length,10000);
 let stop=false;
 const stopped=await runBulkReviewActions(targets,"draft","privacy: test",false,async batch=>{stop=true;return {ok:true,message:"ok",rows:batch.map(r=>({id:r.id,outcome:"changed",message:"ok"}))}},()=>{},()=>stop);
 assert.equal(stopped.rows.filter(r=>r.outcome==="unprocessed").length,9900);
 const interrupted=await runBulkReviewActions(targets,"archived","privacy: test",false,async()=>{throw Error("Lost connection")});
 assert.equal(interrupted.rows.filter(r=>r.outcome==="unknown").length,100);assert.equal(interrupted.rows.filter(r=>r.outcome==="unprocessed").length,9900);
});
