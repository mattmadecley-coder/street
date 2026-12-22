import { NextRequest, NextResponse } from "next/server";
import {DEFAULT_REVIEW_SORT,isReviewSort} from "@/lib/review-sort";
import { getPublicReviews } from "@/lib/store-reviews";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("offset") ?? "0";
  if (!/^\d{1,6}$/.test(raw) || Number(raw) > 100000) return NextResponse.json({error:"Invalid page"},{status:400,headers:{"Cache-Control":"no-store"}});
  const sort=request.nextUrl.searchParams.get("sort")??DEFAULT_REVIEW_SORT;
  if(!isReviewSort(sort))return NextResponse.json({error:"Invalid review sort"},{status:400,headers:{"Cache-Control":"no-store"}});
  try {
    const result = await getPublicReviews(20, Number(raw),sort);
    // Public data is constrained by the database RPC. Explicit field projection adds
    // defense in depth against future admin/private columns being returned.
    return NextResponse.json({
      reviews: result.reviews.map(r=>({id:r.id,display_name:r.display_name,rating:r.rating,review_text:r.review_text,review_date:r.review_date,items:r.items.map(i=>({name:i.name,quantity:i.quantity})),photo_ids:r.photo_ids})),
      review_count:result.review_count,average_rating:result.average_rating,distribution:result.distribution,
    },{headers:{"Cache-Control":"no-store"}});
  } catch {
    return NextResponse.json({error:"Reviews are temporarily unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
