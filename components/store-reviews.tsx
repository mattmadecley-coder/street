"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

type Review={id:string;display_name:string;rating:number;review_text:string;review_date:string;items:{name:string;quantity:number}[];photo_ids:string[]};
type ReviewPage={reviews:Review[];review_count:number;average_rating:number|null;distribution:number[]};
export function useStoreReviews(){
 const [page,setPage]=useState<ReviewPage|null>(null);
 const [failed,setFailed]=useState(false);
 const [loading,setLoading]=useState(true);
 useEffect(()=>{const controller=new AbortController();fetch("/api/store-reviews",{signal:controller.signal,cache:"no-store"}).then(res=>{if(!res.ok)throw Error();return res.json()}).then(setPage).catch(()=>{if(!controller.signal.aborted)setFailed(true)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});return()=>controller.abort()},[]);
 async function more(){if(!page||loading)return;setLoading(true);setFailed(false);try{const response=await fetch("/api/store-reviews?offset="+page.reviews.length,{cache:"no-store"});if(!response.ok)throw Error();const next:ReviewPage=await response.json();setPage({...next,reviews:[...page.reviews,...next.reviews.filter(r=>!page.reviews.some(prev=>prev.id===r.id))]})}catch{setFailed(true)}finally{setLoading(false)}}
 return {page,failed,loading,more};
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
export function StoreReviews({page,loading,failed,more}:ReturnType<typeof useStoreReviews>){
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
  <div className="store-reviews-list">{page.reviews.map(r=><article key={r.id} className="store-review-entry"><div className="store-review-top"><div><strong>{r.display_name}</strong><div className="store-review-rating" aria-label={`${r.rating} out of 5 stars`}><Stars rating={r.rating}/></div></div><time dateTime={r.review_date}>{r.review_date}</time></div><p className="store-review-text">{r.review_text}</p>{r.items.length>0&&<div className="store-review-items"><span>Items reported purchased</span><ul>{r.items.map((item,i)=><li key={i}><span>{item.name}</span><span>× {item.quantity}</span></li>)}</ul></div>}{r.photo_ids.length>0&&<div className="store-review-photos"><span>Review photos</span><div className="store-review-photo-grid">{r.photo_ids.map((id,i)=><button key={id} type="button" aria-label={`Enlarge review photo ${i+1}`} onClick={()=>setActive({ids:r.photo_ids,index:i})}>{expanded?<ReviewPhoto key={id} id={id} alt={`Review photo ${i+1}`}/>:<span className="store-review-photo-placeholder">Photo</span>}</button>)}</div></div>}</article>)}</div>
  {failed&&<p role="status">Could not load more reviews. Please try again.</p>}
  {page.review_count>page.reviews.length&&<button type="button" className="store-review-more" onClick={()=>void more()} disabled={loading}>{loading?"Loading…":"Load more reviews"}</button>}
  </>}
 </div><dialog ref={dialog} className="store-review-lightbox" aria-label="Review photos" onClose={()=>setActive(null)} onClick={e=>{if(e.target===e.currentTarget)dismiss()}} onKeyDown={e=>{if(e.key==="ArrowLeft")move(-1);if(e.key==="ArrowRight")move(1)}}>{active&&<div className="store-review-lightbox-inner"><button type="button" className="store-review-lightbox-close" aria-label="Close photo" onClick={dismiss}>×</button><ReviewPhoto key={active.ids[active.index]} id={active.ids[active.index]} alt={`Review photo ${active.index+1}`} large/>{active.ids.length>1&&<div className="store-review-lightbox-nav"><button type="button" aria-label="Previous photo" onClick={()=>move(-1)}>←</button><span>{active.index+1} / {active.ids.length}</span><button type="button" aria-label="Next photo" onClick={()=>move(1)}>→</button></div>}</div>}</dialog></details>
}
