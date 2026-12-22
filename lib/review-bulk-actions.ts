/** Pure bulk review selection and bounded client orchestration. Server validates every request again. */
export type BulkReviewStatus="draft"|"published"|"archived";
export type ReviewTarget={id:string;status:BulkReviewStatus};
export type BulkOutcome={id:string;outcome:"changed"|"skipped"|"failed"|"unknown"|"unprocessed";message:string};
export type BulkResult={ok:boolean;message:string;rows:BulkOutcome[]};
export const MAX_BULK_SELECTION=20_000;
export const BULK_BATCH_SIZE=100;
export const BULK_PUBLISH_UNAVAILABLE="Bulk publishing is unavailable until reviews have trusted, verified Street-specific customer feedback linkage. Imported source or consent text alone does not establish that linkage.";
export const BULK_REASONS=["consent withdrawn","privacy","duplicate","fraud/spam","irrelevant","policy violation"] as const;
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function isBulkStatus(value:unknown):value is BulkReviewStatus{return value==="draft"||value==="published"||value==="archived"}
export function validateReviewTargets(value:unknown,max=MAX_BULK_SELECTION):ReviewTarget[]{
 if(!Array.isArray(value)||value.length<1||value.length>max)throw Error("Select between 1 and "+max.toLocaleString("en-US")+" reviews.");
 const seen=new Set<string>();
 return value.map((item:unknown)=>{
  if(!item||typeof item!=="object"||!("id" in item)||!("status" in item)||typeof item.id!=="string"||!ID.test(item.id)||!isBulkStatus(item.status))throw Error("Invalid review selection.");
  const id=item.id.toLowerCase();if(seen.has(id))throw Error("Duplicate review selection.");seen.add(id);
  return {id,status:item.status};
 });
}
export function validateBulkRequest(targets:unknown,status:unknown,reason:unknown,attested:unknown,max=MAX_BULK_SELECTION){
 const rows=validateReviewTargets(targets,max);
 if(!isBulkStatus(status))throw Error("Invalid review status.");
 if(typeof reason!=="string"||!reason.trim()||reason.trim().length>500||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(reason))throw Error("Provide a reason of up to 500 characters.");
 const explanation=reason.trim();
 if(status==="published")throw Error(BULK_PUBLISH_UNAVAILABLE);
 if(!BULK_REASONS.some(prefix=>explanation.toLowerCase().startsWith(prefix+":")&&explanation.slice(prefix.length+1).trim().length>0))throw Error("Choose a permitted moderation reason and provide details. Never suppress a review because it is negative.");
 return {targets:rows,status,reason:explanation,attested:attested===true};
}
export function selectVisibleReviews(selected:ReviewTarget[],visible:ReviewTarget[]):ReviewTarget[]{
 const map=new Map(selected.map(r=>[r.id,r]));
 for(const r of visible)if(!map.has(r.id))map.set(r.id,r);
 if(map.size>MAX_BULK_SELECTION)throw Error("Select at most "+MAX_BULK_SELECTION.toLocaleString("en-US")+" reviews.");
 return [...map.values()];
}
export function deselectVisibleReviews(selected:ReviewTarget[],visible:ReviewTarget[]):ReviewTarget[]{
 const ids=new Set(visible.map(r=>r.id));return selected.filter(r=>!ids.has(r.id));
}
export function toggleReviewTarget(selected:ReviewTarget[],target:ReviewTarget):ReviewTarget[]{
 return selected.some(r=>r.id===target.id)?deselectVisibleReviews(selected,[target]):selectVisibleReviews(selected,[target]);
}
export async function runBulkReviewActions(
 targets:ReviewTarget[],status:BulkReviewStatus,reason:string,attested:boolean,
 submit:(targets:ReviewTarget[],status:BulkReviewStatus,reason:string,attested:boolean)=>Promise<BulkResult>,
 progress:(done:number,total:number)=>void=()=>{},shouldStop:()=>boolean=()=>false,
):Promise<BulkResult>{
 const request=validateBulkRequest(targets,status,reason,attested);
 const rows:BulkOutcome[]=[];
 for(let i=0;i<request.targets.length;i+=BULK_BATCH_SIZE){
  if(shouldStop()){
   rows.push(...request.targets.slice(i).map(r=>({id:r.id,outcome:"unprocessed" as const,message:"Stopped before this batch."})));break;
  }
  const batch=request.targets.slice(i,i+BULK_BATCH_SIZE);
  try{
   const response=await submit(batch,request.status,request.reason,request.attested);
   const expected=new Set(batch.map(r=>r.id));
   if(!response.ok||response.rows.length!==batch.length||response.rows.some(r=>!expected.delete(r.id)||!["changed","skipped","failed","unknown"].includes(r.outcome)))throw Error("Incomplete batch response.");
   rows.push(...response.rows);
   progress(i+batch.length,request.targets.length);
  }catch{
   rows.push(...batch.map(r=>({id:r.id,outcome:"unknown" as const,message:"Batch response lost; refresh to verify current status before retrying."})));
   rows.push(...request.targets.slice(i+batch.length).map(r=>({id:r.id,outcome:"unprocessed" as const,message:"Not attempted after interrupted batch."})));
   break;
  }
 }
 const count=(outcome:BulkOutcome["outcome"])=>rows.filter(r=>r.outcome===outcome).length;
 return {ok:count("changed")>0,rows,message:`Changed ${count("changed")}; ${count("skipped")} skipped, ${count("failed")} failed, ${count("unknown")} unconfirmed, ${count("unprocessed")} not attempted.`};
}
