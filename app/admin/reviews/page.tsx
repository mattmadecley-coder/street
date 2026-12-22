import { requirePermission } from "@/lib/admin-guard";
import { listAdminReviews } from "@/lib/store-reviews";
import { ReviewsManager } from "./reviews-manager";

export const dynamic = "force-dynamic";
export const metadata = {title:"Store reviews"};
export default async function ReviewsPage({searchParams}:{searchParams:Promise<{page?:string}>}){
 await requirePermission("reviews.manage");
 const {page:raw}=await searchParams;
 const page=Math.max(1,Math.min(10000,Number.parseInt(raw??"1",10)||1));
 const rows=await listAdminReviews(51,(page-1)*50);
 return <ReviewsManager rows={rows.slice(0,50)} page={page} hasMore={rows.length>50}/>;
}
