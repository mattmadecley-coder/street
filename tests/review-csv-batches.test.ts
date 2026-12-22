// @ts-nocheck -- isolated real action entry points, no external database or real reviews.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";
import {planReviewCsvUpload,previewReviewUpload,importReviewUpload,REVIEW_CSV_COLUMNS,MAX_UPLOAD_ROWS,MAX_UPLOAD_BYTES,BATCH_ROWS} from "../lib/review-csv-batches.ts";
import * as bulkActions from "../lib/review-bulk-actions.ts";
import * as validation from "../lib/review-import-validation.ts";
const require=createRequire(import.meta.url);
const header=REVIEW_CSV_COLUMNS.join(",");
function row(n,consent="true",reviewText="Isolated fixture "+n){
 return ['Test '+n, String(n%5+1), '"'+reviewText.replace(/"/g,'""')+'"', '2026-01-01','Isolated test source',consent,'Test permission reference','','',''].join(",");
}
const csv=(rows)=>header+"\r\n"+rows.join("\r\n");
function actionFixture(){
 const saved=new Map(), permissions=[], sizes=[];
 const source=readFileSync(new URL("../app/admin/reviews/actions.ts",import.meta.url),"utf8");
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const compiled={exports:{}};
 const bindings={
 "next/cache":{revalidatePath(){},revalidateTag(){}},
 "@/lib/admin-guard":{requirePermission:async p=>{permissions.push(p);assert.equal(p,"reviews.manage");return {email:"test-admin"}},actorOf:()=>({label:"test-admin"})},
 "@/lib/supabase-rest":{supabaseRest:async()=>[]},
 "@/lib/store-reviews":{
   findReviewDuplicates:async inputs=>{sizes.push(inputs.length);return inputs.map(i=>saved.has(validation.reviewDuplicateKey(i)))},
   createReview:async (i,actor)=>{assert.equal(actor,"test-admin");assert.equal(i.consent,true);assert.ok(i.consent_evidence);assert.equal("status" in i,false);const k=validation.reviewDuplicateKey(i);if(saved.has(k))throw Error("Duplicate review (already recorded)");if(i.display_name==="Test 222"&&!saved.has("simulated-retry")){saved.set("simulated-retry",null);throw Error("Connection lost");}saved.set(k,i)}
 },
 "@/lib/review-import-validation":validation,
 "@/lib/review-bulk-actions":bulkActions,
 "@/lib/review-image-normalization":{},
 };
 new Function("require","module","exports",output)((s)=>{if(Object.hasOwn(bindings,s))return bindings[s];if(s==="node:crypto")return require(s);throw Error("Unexpected dependency "+s)},compiled,compiled.exports);
 return {actions:compiled.exports,saved,permissions,sizes};
}
test("10,000 isolated rows plan into bounded chunks and keep physical source lines",()=>{
 const source=csv(Array.from({length:10000},(_,i)=>row(i+1)));
 const batches=planReviewCsvUpload(source);
 assert.equal(batches.length,100);
 assert.equal(batches.reduce((n,b)=>n+Object.keys(b.lineMap).length,0),10000);
 for(const b of batches){assert.ok(Object.keys(b.lineMap).length<=BATCH_ROWS);assert.ok(Buffer.byteLength(JSON.stringify(b.csv))<=400000); assert.ok(validation.parseReviewCsv(b.csv).length<=200);}
 assert.equal(batches.at(-1).lineMap[101],10001);
 assert.throws(()=>planReviewCsvUpload(csv(Array(MAX_UPLOAD_ROWS+1).fill(row(1)))),/At most 20000/);
 assert.throws(()=>planReviewCsvUpload("x".repeat(MAX_UPLOAD_BYTES+1)),/at most 20000 KB/);
});
test("batch serialization preserves quoted commas, multiline review and malformed row mapping",()=>{
 const lines=Array.from({length:99},(_,i)=>row(i+1));
 lines.push(row(100,"true",'Line one, with "quotes"\r\nLine two'),"malformed",row(102));
 const batches=planReviewCsvUpload(csv(lines));
 assert.equal(batches.length,2);
 const first=validation.parseReviewCsv(batches[0].csv);
 assert.equal(first.at(-1).fields.review_text,'Line one, with "quotes"\r\nLine two');
 const second=validation.parseReviewCsv(batches[1].csv);
 assert.equal(batches[1].lineMap[second[0].line],103);
 assert.equal(second[0].fields,null);
 assert.equal(batches[1].lineMap[second[1].line],104);
});
test("real server actions preview and import >200 rows, reject cross-batch duplicate and invalid consent, report unknown, retry idempotently",async()=>{
 const fixture=actionFixture();const lines=Array.from({length:245},(_,i)=>row(i+1));
 lines[100]=row(1);lines[201]=row(202,"false");lines.push("bad,row");
 const batches=planReviewCsvUpload(csv(lines));const progresses=[];
 const preview=await previewReviewUpload(batches,fixture.actions.previewReviewCsv,(done,total)=>progresses.push([done,total]));
 assert.deepEqual(progresses,[[1,3],[2,3],[3,3]]);
 assert.equal(preview.rows.length,246);
 assert.equal(preview.rows.find(r=>r.line===102).outcome,"duplicate");
 assert.equal(preview.rows.find(r=>r.line===203).outcome,"invalid");
 assert.equal(preview.rows.at(-1).outcome,"invalid");
 const result=await importReviewUpload(batches,fixture.actions.importReviewCsv);
 assert.equal(result.rows.filter(r=>r.outcome==="imported").length,242);
 assert.equal(result.rows.filter(r=>r.outcome==="unknown").length,1);
 assert.equal(result.rows.filter(r=>r.outcome==="duplicate").length,1);
 assert.equal(result.rows.filter(r=>r.outcome==="invalid").length,2);
 assert.equal(result.rows.find(r=>r.line===223).outcome,"unknown");
 const retry=await importReviewUpload(batches,fixture.actions.importReviewCsv);
 assert.equal(retry.rows.filter(r=>r.outcome==="imported").length,1);
 assert.equal(retry.rows.filter(r=>r.outcome==="duplicate").length,243);
 assert.ok(fixture.sizes.every(n=>n<=100));
 assert.ok(fixture.permissions.every(p=>p==="reviews.manage"));
 assert.match(result.message,/No reviews were published/);
 const allRatings=new Set([...fixture.saved.values()].filter(Boolean).map(x=>x.rating));assert.deepEqual([...allRatings].sort(),[1,2,3,4,5]);
});
test("lost response or explicit stop preserves completed outcomes and marks remaining rows honestly",async()=>{
 const batches=planReviewCsvUpload(csv(Array.from({length:245},(_,i)=>row(i+1))));
 let calls=0;
 const result=await importReviewUpload(batches,async c=>{calls++;if(calls===2)throw Error("network response lost");return {ok:true,message:"ok",rows:validation.parseReviewCsv(c).map(r=>({line:r.line,name:r.fields.display_name,outcome:"imported",message:"ok"}))}});
 assert.equal(calls,2);assert.equal(result.rows.filter(r=>r.outcome==="imported").length,100);assert.equal(result.rows.filter(r=>r.outcome==="unknown").length,100);assert.equal(result.rows.filter(r=>r.outcome==="unprocessed").length,45);
 let stop=false; const stopped=await importReviewUpload(batches,async c=>{stop=true;return {ok:true,message:"ok",rows:validation.parseReviewCsv(c).map(r=>({line:r.line,name:r.fields.display_name,outcome:"imported",message:"ok"}))}},()=>{},()=>stop);
 assert.equal(stopped.rows.filter(r=>r.outcome==="imported").length,100);assert.equal(stopped.rows.filter(r=>r.outcome==="unprocessed").length,145);
});
