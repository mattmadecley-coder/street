"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { requirePermission, actorOf } from "@/lib/admin-guard";
import { supabaseRest } from "@/lib/supabase-rest";
import {
  createReview, editReview, redactReview, setReviewStatus, addReviewPhoto, removeReviewPhoto, findReviewDuplicates, getReviewPhoto,
  type ReviewInput, type ReviewItem,
} from "@/lib/store-reviews";
import { cleanReviewId, parseReviewCsv, reviewDuplicateKey, textField, validateReviewFields, type ReviewFields } from "@/lib/review-import-validation";
import type { CsvPreviewRow, CsvImportRow, CsvPreviewResult, CsvImportResult } from "@/lib/review-csv-batches";
import {validateBulkRequest,validateReviewTargets,MAX_BULK_SELECTION,BULK_BATCH_SIZE,type ReviewTarget,type BulkResult,type BulkOutcome,type BulkReviewStatus} from "@/lib/review-bulk-actions";
import { normalizeReviewImage } from "@/lib/review-image-normalization";

type ProductRow={id:string;title:string;brands:{name:string}|null};
type BrandRow={id:string;name:string};
export type ProductOption={id:string;name:string};
type Result={ok:boolean;message:string;id?:string};
function changed(){revalidatePath("/admin/reviews");revalidateTag("street-store-reviews","max");}
const failure=(e:unknown):Result=>({ok:false,message:e instanceof Error? e.message:"Review action failed."});
const actor = async () => actorOf(await requirePermission("reviews.manage")).label;
const productName=(r:ProductRow)=>[r.brands?.name,r.title].filter(Boolean).join(" ");

async function resolveItems(items:ReviewItem[]):Promise<ReviewItem[]>{
 if(!items.length)return [];
 const q=new URLSearchParams({select:"id,title,brands(name)",id:"in.("+items.map(x=>cleanReviewId(x.product_id)).join(",")+")"});
 const rows=await supabaseRest<ProductRow[]>("products?"+q,{noStore:true});
 const map=new Map(rows.map(r=>[r.id,productName(r)]));
 return items.map(i=>{const name=map.get(i.product_id);if(!name)throw new Error("A purchased item does not match an existing catalog product.");return {...i,name};});
}
export async function searchReviewProducts(query:string):Promise<ProductOption[]>{
 await requirePermission("reviews.manage");
 const q=typeof query==="string"?query.trim().replace(/[%*,()\\]/g," ").slice(0,80):"";
 if(q.length<2)return [];
 const p=new URLSearchParams({select:"id,title,brands(name)",title:"ilike.*"+q+"*",limit:"12",is_active:"eq.true",order:"title.asc"});
 const b=new URLSearchParams({select:"id,name",name:"ilike.*"+q+"*",limit:"8"});
 const [products,brands]=await Promise.all([supabaseRest<ProductRow[]>("products?"+p,{noStore:true}),supabaseRest<BrandRow[]>("brands?"+b,{noStore:true})]);
 let fromBrands:ProductRow[]=[];
 if(brands.length){
   const bp=new URLSearchParams({select:"id,title,brands(name)",brand_id:"in.("+brands.map(x=>cleanReviewId(x.id)).join(",")+")",limit:"12",is_active:"eq.true",order:"title.asc"});
   fromBrands=await supabaseRest<ProductRow[]>("products?"+bp,{noStore:true});
 }
 return Array.from(new Map([...products,...fromBrands].map(r=>[r.id,{id:r.id,name:productName(r)}])).values()).slice(0,12);
}
async function validated(fields:ReviewFields,allowRevocation=false):Promise<ReviewInput>{
 const input=validateReviewFields(fields,allowRevocation);
 return {...input,items:await resolveItems(input.items)};
}
export async function saveReviewDraft(fields:ReviewFields, id?:string, reason?:string):Promise<Result>{
 const who=await actor();
 try{
  const row=await validated(fields,Boolean(id));
  if(id){
   const {rating: _rating,review_text: _review_text,...metadata}=row;
   // Source review and rating are immutable; storage only receives metadata.
   void _rating;void _review_text;
   await editReview(cleanReviewId(id),metadata,textField(reason??"","Metadata correction reason",500),who);
   changed();return {ok:true,message:"Review metadata saved.",id};
  }
  const newId=await createReview(row,who);changed();return {ok:true,message:"Draft created; verify the source and consent before publishing.",id:newId};
 }catch(e){return failure(e)}
}

async function inspectCsv(csv:string):Promise<{report:CsvPreviewRow[];valid:{line:number;input:ReviewInput}[]}>{
 const parsed=parseReviewCsv(csv);const prelim: {line:number;input:ReviewInput}[]=[];const report:CsvPreviewRow[]=[];
 const seen=new Set<string>();
 for(const row of parsed){
  if(!row.fields){report.push({line:row.line,name:"",valid:false,outcome:"invalid",message:row.error??"Invalid row"});continue;}
  try{
   const input=validateReviewFields(row.fields);
   const key=reviewDuplicateKey(input);
   if(seen.has(key)){report.push({line:row.line,name:input.display_name,valid:false,outcome:"duplicate",message:"Duplicate in this CSV."});continue;}
   seen.add(key);prelim.push({line:row.line,input});
  }catch(e){report.push({line:row.line,name:String(row.fields.display_name??"").slice(0,100),valid:false,outcome:"invalid",message:e instanceof Error?e.message:"Invalid row."});}
 }
 // Resolve all product IDs in bounded batches; don't fan out to 200 requests.
 const unique=Array.from(new Set(prelim.flatMap(r=>r.input.items.map(i=>i.product_id))));
 const names=new Map<string,string>();
 for(let i=0;i<unique.length;i+=80){
  const chunk=unique.slice(i,i+80);
  const q=new URLSearchParams({select:"id,title,brands(name)",id:"in.("+chunk.join(",")+")"});
  const rows=await supabaseRest<ProductRow[]>("products?"+q,{noStore:true});
  for(const r of rows)names.set(r.id,productName(r));
 }
 const checked:typeof prelim=[];
 for(const r of prelim){
  if(r.input.items.some(i=>!names.has(i.product_id))){report.push({line:r.line,name:r.input.display_name,valid:false,outcome:"invalid",message:"Purchased item ID not found in catalog."});continue;}
  checked.push({line:r.line,input:{...r.input,items:r.input.items.map(i=>({...i,name:names.get(i.product_id)!}))}});
 }
 const duplicates=checked.length?await findReviewDuplicates(checked.map(r=>r.input)):[];
 const valid:{line:number;input:ReviewInput}[]=[];
 checked.forEach((r,i)=>{
  if(duplicates[i])report.push({line:r.line,name:r.input.display_name,valid:false,outcome:"duplicate",message:"Duplicate already in reviews."});
  else{valid.push(r);report.push({line:r.line,name:r.input.display_name,valid:true,outcome:"ready",duplicateKey:reviewDuplicateKey(r.input),message:"Ready to import as draft."});}
 });
 return {report:report.sort((a,b)=>a.line-b.line),valid};
}
export async function previewReviewCsv(csv:string):Promise<CsvPreviewResult>{
 await requirePermission("reviews.manage");
 try{const {report}=await inspectCsv(csv);return {ok:true,message:report.filter(r=>r.valid).length+" valid rows",rows:report};}
 catch(e){return {...failure(e),rows:[]};}
}
export async function importReviewCsv(csv:string):Promise<CsvImportResult>{
 const who=await actor();
 try{
  // Each batch is independently re-parsed, validated, DB-checked and inserted as drafts.
  const {report,valid}=await inspectCsv(csv);
  const rows:CsvImportRow[]=report.filter(r=>!r.valid).map(r=>({line:r.line,name:r.name,outcome:r.outcome==="duplicate"?"duplicate":"invalid",message:r.message}));
  for(const {line,input} of valid){
   try{await createReview(input,who);rows.push({line,name:input.display_name,outcome:"imported",message:"Draft imported."});}
   catch(e){const duplicate=e instanceof Error&&/duplicate review|duplicate key/i.test(e.message);rows.push({line,name:input.display_name,outcome:duplicate?"duplicate":"unknown",message:duplicate?"Duplicate already in reviews.":"Save could not be confirmed; retry this CSV to verify."});}
  }
  // Draft writes have no public cache effect. The client refreshes the no-store admin list once all batches finish.
  return {ok:true,message:"Batch checked; no reviews published.",rows:rows.sort((a,b)=>a.line-b.line)};
 }catch(e){return {...failure(e),rows:[]};}
}
export async function moderateReview(id:string, status:"draft"|"published"|"archived", reason:string):Promise<Result>{
 const who=await actor();
 try{if(!["draft","published","archived"].includes(status))throw new Error("Invalid review status.");
  await setReviewStatus(cleanReviewId(id),status,textField(reason,"Moderation reason",500),who);changed();return {ok:true,message:"Review status updated."};
 }catch(e){return failure(e)}
}
export async function redactReviewText(id:string, exact:string,reason:string):Promise<Result>{
 const who=await actor();
 try{await redactReview(cleanReviewId(id),textField(exact,"Exact text to redact",1000),textField(reason,"Redaction reason",500),who);changed();return {ok:true,message:"Redaction saved. Original text and audit retained."};}catch(e){return failure(e)}
}
export async function uploadReviewPhoto(form:FormData):Promise<Result>{
 const who=await actor();
 try{
  const file=form.get("photo");
  if(!(file instanceof File))throw new Error("Select an image.");
  const consent=textField(form.get("photoConsent"),"Photo publication consent evidence",1000);
  if(form.get("authorized")!=="yes")throw new Error("Confirm the image is cleared for publication.");
  const {base64,mime}=await normalizeReviewImage(file);
  await addReviewPhoto(cleanReviewId(form.get("id")),base64,mime,consent,who);
  changed();return {ok:true,message:"Private image stored. Published reviews expose only consented photos."};
 }catch(e){return failure(e)}
}
export async function deleteReviewPhoto(id:string,photoId:string,reason:string):Promise<Result>{
 const who=await actor();
 try{await removeReviewPhoto(cleanReviewId(id),cleanReviewId(photoId),textField(reason,"Photo removal reason",500),who);changed();return {ok:true,message:"Photo removed from public display."};}catch(e){return failure(e)}
}

export async function loadAdminReviewPhoto(id:string):Promise<string|null>{
 await requirePermission("reviews.manage");
 try{const photo=await getReviewPhoto(cleanReviewId(id),false);if(!photo||!["image/jpeg","image/webp"].includes(photo.mime)||photo.base64.length>800000)return null;return "data:"+photo.mime+";base64,"+photo.base64;}catch{return null;}
}


/** Exact snapshot of eligible selections across every matching page; no review text or private evidence returned. */
export async function selectReviewResults(status:string,query:string):Promise<{ok:boolean;message:string;rows:ReviewTarget[];matched_count:number;truncated:boolean}>{
 await requirePermission("reviews.manage");
 try{
  if(!["all","draft","published","archived"].includes(status)||typeof query!=="string"||query.length>160)throw Error("Invalid selection filter.");
  const result=await supabaseRest<{rows:ReviewTarget[];matched_count:number;truncated:boolean}>("rpc/admin_store_review_selection",{method:"POST",noStore:true,body:{p_status:status,p_query:query.trim(),p_limit:MAX_BULK_SELECTION}});
  if(!Number.isInteger(result.matched_count)||result.matched_count<0||!Array.isArray(result.rows)||result.rows.length>MAX_BULK_SELECTION)throw Error("Invalid selection response.");
  if(result.truncated||result.matched_count>MAX_BULK_SELECTION)return {ok:false,message:"Over 20,000 matching reviews. Narrow the filter before selecting all.",rows:[],matched_count:result.matched_count,truncated:true};
  const rows=result.rows.length?validateReviewTargets(result.rows):[];
  if(rows.length!==result.matched_count)throw Error("Incomplete selection. Please retry.");
  return {ok:true,message:rows.length.toLocaleString("en-US")+" matching reviews selected.",rows,matched_count:rows.length,truncated:false};
 }catch(e){return {ok:false,message:e instanceof Error?e.message:"Could not select reviews.",rows:[],matched_count:0,truncated:false};}
}
/** Every batch re-authenticates and enforces exact selected status. SQL locks each row before moderation. */
export async function bulkModerateReviews(targets:ReviewTarget[],status:BulkReviewStatus,reason:string,attested:boolean):Promise<BulkResult>{
 const who=await actor();
 try{
  const input=validateBulkRequest(targets,status,reason,attested,BULK_BATCH_SIZE);
  const rows=await supabaseRest<BulkOutcome[]>("rpc/admin_store_review_bulk_status",{method:"POST",noStore:true,body:{p_targets:input.targets,p_status:input.status,p_reason:input.reason,p_attested:input.attested,p_actor:who}});
  const expected=new Set(input.targets.map(r=>r.id));
  if(!Array.isArray(rows)||rows.length!==input.targets.length||rows.some(r=>!expected.delete(r.id)||!["changed","skipped","failed"].includes(r.outcome)||typeof r.message!=="string"))throw Error("Unexpected moderation response.");
  // The public reviews and admin list already read no-store. Client refreshes once after the batch run.
  return {ok:true,message:"Batch completed.",rows};
 }catch(e){return {...failure(e),rows:[]};}
}
