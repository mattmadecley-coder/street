import { hasPermission } from "@/lib/admin-guard";
import { getReviewPhoto } from "@/lib/store-reviews";
import { cleanReviewId } from "@/lib/review-import-validation";

export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 if(!await hasPermission("reviews.manage"))return new Response(null,{status:403,headers:{"Cache-Control":"private, no-store"}});
 try{
  const {id}=await params;
  const photo=await getReviewPhoto(cleanReviewId(id),false);
  if(!photo)return new Response(null,{status:404});
  return new Response(new Uint8Array(Buffer.from(photo.base64,"base64")),{headers:{"Content-Type":photo.mime,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"inline"}});
 }catch{return new Response(null,{status:404,headers:{"Cache-Control":"private, no-store"}})}
}
