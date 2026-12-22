"use client";
import Image from "next/image";
import {DEFAULT_REVIEW_SORT,REVIEW_SORT_OPTIONS,isReviewSort,type ReviewSort} from "@/lib/review-sort";
import { useCallback,useEffect, useRef, useState } from "react";

type Review={id:string;display_name:string;rating:number;review_text:string;review_date:string;items:{name:string;quantity:number}[];photo_ids:string[]};
type ReviewPage={reviews:Review[];review_count:number;average_rating:number|null;distribution:number[]};
async function fetchReviewPage(order:ReviewSort,start:number,signal:AbortSignal):Promise<ReviewPage>{
 const response=await fetch("/api/store-reviews?sort="+encodeURIComponent(order)+"&offset="+start,{cache:"no-store",signal});
 if(!response.ok)throw Error();
 return response.json();
}
export function useStoreReviews(){
 const [page,setPage]=useState<ReviewPage|null>(null);
 const [sort,setSort]=useState<ReviewSort>(DEFAULT_REVIEW_SORT);
 const [offset,setOffset]=useState(0);
 const [failed,setFailed]=useState(false);
 const [loading,setLoading]=useState(true);
 const request=useRef<AbortController|null>(null);
 const load=useCallback(async (order:ReviewSort,start:number,replace:boolean)=>{
  // Cancel old pagination when sorting changes; a late response cannot insert rows
  // from another order. Offset tracks consumed server rows, not deduplicated UI rows.
  request.current?.abort();const controller=new AbortController();request.current=controller;
  try{
   const next=await fetchReviewPage(order,start,controller.signal);
   if(controller.signal.aborted)return;
   setPage(previous=>replace||!previous?next:{...next,reviews:[...previous.reviews,...next.reviews.filter(r=>!previous.reviews.some(old=>old.id===r.id))]});
   setOffset(next.reviews.length?start+next.reviews.length:next.review_count);
  }catch{if(!controller.signal.aborted)setFailed(true)}
  finally{if(!controller.signal.aborted)setLoading(false)}
 },[]);
 useEffect(()=>{
  const controller=new AbortController();request.current=controller;
  fetchReviewPage(DEFAULT_REVIEW_SORT,0,controller.signal).then(next=>{
   if(!controller.signal.aborted){setPage(next);setOffset(next.reviews.length||next.review_count);}
  }).catch(()=>{if(!controller.signal.aborted)setFailed(true)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>request.current?.abort();
 },[]);
 function changeSort(order:ReviewSort){
  if(order===sort)return;
  request.current?.abort();setSort(order);setOffset(0);setLoading(true);setFailed(false);
  // Retain the overall rating/count while the newly ordered first page loads,
  // but do not display old-order rows as though they were in the selected sort.
  setPage(previous=>previous?{...previous,reviews:[]}:null);
  void load(order,0,true);
 }
 function more(){if(!loading&&page){setLoading(true);setFailed(false);void load(sort,offset,offset===0)}}
 return {page,sort,changeSort,failed,loading,more,hasMore:!!page&&offset<page.review_count};
}
function ReviewPhoto({id,alt,large=false}:{id:string;alt:string;large?:boolean}){
 const [url,setUrl]=useState("");
 useEffect(()=>{
  const controller=new AbortController();let objectUrl="";
  fetch("/api/store-reviews/photo/"+encodeURIComponent(id),{method:"POST",headers:{"x-street-review-photo":"1"},cache:"no-store",signal:controller.signal})
   .then(r=>{if(!r.ok)throw Error();return r.blob()}).then(blob=>{if(!controller.signal.aborted){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl)}}).catch(()=>{});
  return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)};
 },[id]);
 return url?<Image unoptimized width={large?580:76} height={large?580:76} src={url} alt={alt}/>:<span className="store-review-photo-placeholder">Photo</span>;
}
function Stars({rating}:{rating:number}){
 return <span className="store-rating-stars" aria-hidden="true">{[0,1,2,3,4].map(i=><span className="store-rating-star" key={i}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="m10 1.8 2.5 5.1 5.6.8-4 3.9.9 5.5-5-2.6-5 2.6.9-5.5-4-3.9 5.6-.8z"/></svg><span className="store-rating-star-fill" style={{width:`${Math.max(0,Math.min(1,rating-i))*100}%`}}><svg viewBox="0 0 20 20" fill="currentColor"><path d="m10 1.8 2.5 5.1 5.6.8-4 3.9.9 5.5-5-2.6-5 2.6.9-5.5-4-3.9 5.6-.8z"/></svg></span></span>)}</span>
}
export function StoreRating({page}:{page:ReviewPage|null}){
 if(!page?.review_count||page.average_rating===null)return null;
 return <button type="button" className="store-rating-button" onClick={()=>{const target=document.getElementById("store-reviews");if(target instanceof HTMLDetailsElement){target.open=true;target.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});target.querySelector("summary")?.focus({preventScroll:true})}}} aria-controls="store-reviews" aria-label={`Street store rating ${page.average_rating.toFixed(1)} out of 5 from ${page.review_count} store reviews, not product reviews`}><span className="store-rating-main"><Stars rating={page.average_rating}/><span className="store-rating-number">{page.average_rating.toFixed(1)} ({page.review_count})</span></span><span className="store-rating-label">Street store rating</span></button>
}
export function StoreReviews({page,sort,changeSort,loading,failed,more,hasMore}:ReturnType<typeof useStoreReviews>){
 const [expanded,setExpanded]=useState(false);
 const [active,setActive]=useState<{ids:string[];index:number}|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(active&&dialog.current&&!dialog.current.open)dialog.current.showModal()},[active]);
 function dismiss(){dialog.current?.close();setActive(null)}
 function move(delta:number){setActive(v=>v?{...v,index:(v.index+delta+v.ids.length)%v.ids.length}:null)}
 if(!page?.review_count)return null;

 return <details id="store-reviews" className="store-reviews" onToggle={e=>setExpanded(e.currentTarget.open)}><summary>Reviews</summary><div className="store-reviews-content">
  <strong>Street store reviews</strong>
  {!page? <p>{failed?"Reviews are temporarily unavailable.": "Loading reviews…"}</p>:!page.review_count?<p>No store reviews have been published yet.</p>:<>
  <div className="store-reviews-summary"><div><p className="store-reviews-score">{page.average_rating?.toFixed(1)} <span>/ 5</span></p><Stars rating={page.average_rating??0}/></div><div className="store-reviews-summary-copy"><span>{page.review_count} store reviews · reviews are for Street as a whole, not this specific product.</span></div></div>
  <div className="store-reviews-breakdown" aria-label="Store rating distribution">{[5,4,3,2,1].map(n=>{const count=page.distribution[n-1]??0;return <div key={n} className="store-reviews-breakdown-row"><span>{n} ★</span><span className="store-reviews-track"><span style={{width:`${count/page.review_count*100}%`}}/></span><span>{count}</span></div>})}</div>
  <div className="store-reviews-sort"><label htmlFor="store-review-sort">Sort reviews</label><select id="store-review-sort" value={sort} onChange={e=>{if(isReviewSort(e.target.value))changeSort(e.target.value)}}>{REVIEW_SORT_OPTIONS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
  {sort==="photos"&&<p className="store-reviews-sort-note">Reviews with photos first, then newest. Star ratings do not affect this order.</p>}
  {loading&&!page.reviews.length&&<p role="status">Loading reviews…</p>}
  <div className="store-reviews-list">{page.reviews.map(r=><article key={r.id} className="store-review-entry"><div className="store-review-top"><div><strong>{r.display_name}</strong><div className="store-review-rating" aria-label={`${r.rating} out of 5 stars`}><Stars rating={r.rating}/></div></div><time dateTime={r.review_date}>{r.review_date}</time></div><p className="store-review-text">{r.review_text}</p>{r.items.length>0&&<div className="store-review-items"><span>Items reported purchased</span><ul>{r.items.map((item,i)=><li key={i}><span>{item.name}</span><span>× {item.quantity}</span></li>)}</ul></div>}{r.photo_ids.length>0&&<div className="store-review-photos"><span>Review photos</span><div className="store-review-photo-grid">{r.photo_ids.map((id,i)=><button key={id} type="button" aria-label={`Enlarge review photo ${i+1}`} onClick={()=>setActive({ids:r.photo_ids,index:i})}>{expanded?<ReviewPhoto key={id} id={id} alt={`Review photo ${i+1}`}/>:<span className="store-review-photo-placeholder">Photo</span>}</button>)}</div></div>}</article>)}</div>
  {failed&&<p role="status">Could not load reviews. Please try again.</p>}
  {hasMore&&<button type="button" className="store-review-more" onClick={()=>void more()} disabled={loading}>{loading?"Loading…":"Load more reviews"}</button>}
  </>}
 </div><dialog ref={dialog} className="store-review-lightbox" aria-label="Review photos" onClose={()=>setActive(null)} onClick={e=>{if(e.target===e.currentTarget)dismiss()}} onKeyDown={e=>{if(e.key==="ArrowLeft")move(-1);if(e.key==="ArrowRight")move(1)}}>{active&&<div className="store-review-lightbox-inner"><button type="button" className="store-review-lightbox-close" aria-label="Close photo" onClick={dismiss}>×</button><ReviewPhoto key={active.ids[active.index]} id={active.ids[active.index]} alt={`Review photo ${active.index+1}`} large/>{active.ids.length>1&&<div className="store-review-lightbox-nav"><button type="button" aria-label="Previous photo" onClick={()=>move(-1)}>←</button><span>{active.index+1} / {active.ids.length}</span><button type="button" aria-label="Next photo" onClick={()=>move(1)}>→</button></div>}</div>}</dialog></details>
}
