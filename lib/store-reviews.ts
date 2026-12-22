import "server-only";
import { supabaseRest } from "@/lib/supabase-rest";
import {DEFAULT_REVIEW_SORT,type ReviewSort} from "@/lib/review-sort";
import { cleanUuid } from "@/lib/admin-input";

export type ReviewItem={product_id:string;name:string;quantity:number};
export type ReviewInput={
  display_name:string;rating:number;review_text:string;review_date:string;source:string;
  consent_evidence:string;consent:boolean;items:ReviewItem[];order_evidence?:string;photo_links?:string[];
};
export type ReviewStatus="draft"|"published"|"archived";
export type AuditEntry={action:string;actor:string;reason:string;created_at:string;detail:unknown};
export type AdminReview=ReviewInput & {
  id:string;status:ReviewStatus;original_text:string;original_rating:number;created_at:string;updated_at:string;
  photos:{id:string;created_at:string;consent_evidence:string}[];audit:AuditEntry[];
};
export type ReviewMetadata=Omit<ReviewInput,"rating"|"review_text">;
export type PublicReview={id:string;display_name:string;rating:number;review_text:string;review_date:string;items:Omit<ReviewItem,"product_id">[];photo_ids:string[]};
export type PublicReviewPage={reviews:PublicReview[];review_count:number;average_rating:number|null;distribution:number[]};
export type ReviewPhoto={mime:"image/jpeg"|"image/webp";base64:string};

function rpc<T>(name:string,body:Record<string,unknown>){
  return supabaseRest<T>("rpc/"+name,{method:"POST",body,noStore:true});
}
function clamp(value:number,min:number,max:number){
  return Number.isFinite(value)?Math.max(min,Math.min(max,Math.trunc(value))):min;
}
function id(value:string){return cleanUuid(value,"review id")}
export function getPublicReviews(limit=20,offset=0,sort:ReviewSort=DEFAULT_REVIEW_SORT){
  return rpc<PublicReviewPage>("public_store_reviews_sorted",{p_limit:clamp(limit,1,50),p_offset:clamp(offset,0,100000),p_sort:sort});
}
export function listAdminReviews(limit=50,offset=0){
  return rpc<AdminReview[]>("admin_store_review_list",{p_limit:clamp(limit,1,100),p_offset:clamp(offset,0,100000),p_id:null});
}
export async function getAdminReview(reviewId:string){
  return (await rpc<AdminReview[]>("admin_store_review_list",{p_limit:1,p_offset:0,p_id:id(reviewId)}))[0]??null;
}
export function createReview(input:ReviewInput,actor:string){
  return rpc<string>("admin_store_review_create",{p_input:input,p_actor:actor});
}
export function findReviewDuplicates(inputs:ReviewInput[]){
  if(inputs.length>500)throw new Error("Maximum 500 duplicate checks");
  return rpc<boolean[]>("admin_store_review_duplicates",{p_inputs:inputs});
}
export async function editReview(reviewId:string,metadata:ReviewMetadata,reason:string,actor:string){
  await rpc<null>("admin_store_review_edit",{p_id:id(reviewId),p_input:metadata,p_reason:reason,p_actor:actor});
}
export async function redactReview(reviewId:string,exactText:string,reason:string,actor:string){
  await rpc<null>("admin_store_review_redact",{p_id:id(reviewId),p_exact:exactText,p_reason:reason,p_actor:actor});
}
export async function setReviewStatus(reviewId:string,status:ReviewStatus,reason:string,actor:string){
  await rpc<null>("admin_store_review_status",{p_id:id(reviewId),p_status:status,p_reason:reason,p_actor:actor});
}
export function addReviewPhoto(reviewId:string,base64:string,mime:string,consentEvidence:string,actor:string){
  return rpc<string>("admin_store_review_photo_add",{p_id:id(reviewId),p_base64:base64,p_mime:mime,p_consent_evidence:consentEvidence,p_actor:actor});
}
export async function removeReviewPhoto(reviewId:string,photoId:string,reason:string,actor:string){
  await rpc<null>("admin_store_review_photo_remove",{p_id:id(reviewId),p_photo_id:id(photoId),p_reason:reason,p_actor:actor});
}
export function getReviewPhoto(photoId:string,publicOnly=true){
  return rpc<ReviewPhoto|null>(publicOnly?"public_store_review_photo":"admin_store_review_photo",{p_id:id(photoId)});
}
