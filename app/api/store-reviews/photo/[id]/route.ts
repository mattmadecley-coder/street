import { getReviewPhoto } from "@/lib/store-reviews";
export const dynamic = "force-dynamic";
// The browser explicitly fetches bytes into a blob URL. GET cannot obtain image bytes,
// and Next's optimizer strips all headers even for internal POST requests.
export function GET(){return new Response(null,{status:405,headers:{"Cache-Control":"no-store","Allow":"POST"}})}
export async function POST(request: Request,{params}:{params:Promise<{id:string}>}) {
 if(request.headers.get("x-street-review-photo")!=="1")return new Response(null,{status:403,headers:{"Cache-Control":"no-store"}});
 const {id}=await params;
 if(!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id)) return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
 try{
  const photo=await getReviewPhoto(id,true);
  if(!photo||!["image/jpeg","image/webp"].includes(photo.mime))return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
  const bytes=Buffer.from(photo.base64,"base64");
  if(!bytes.length||bytes.length>1000000)return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
  return new Response(new Uint8Array(bytes),{headers:{"Content-Type":photo.mime,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"inline","Cross-Origin-Resource-Policy":"same-origin"}});
 }catch{return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}})}
}
