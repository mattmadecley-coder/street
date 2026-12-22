"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import type {AdminReview,ReviewItem} from "@/lib/store-reviews";
import type {ReviewFields} from "@/lib/review-import-validation";
import {searchReviewProducts,saveReviewDraft,previewReviewCsv,importReviewCsv,moderateReview,redactReviewText,uploadReviewPhoto,deleteReviewPhoto,loadAdminReviewPhoto,type ProductOption,type CsvPreviewRow} from "./actions";
import {previewableReviewSources} from "@/lib/review-source-preview";
import styles from "./reviews.module.css";

const EMPTY:ReviewFields={display_name:"",rating:"5",review_text:"",review_date:"",source:"",consent:"false",consent_evidence:"",items:"",photo_links:"",order_evidence:""};
type Result={ok:boolean;message:string;id?:string};
const CSV_HEADER="display_name,rating,review_text,review_date,source,consent,consent_evidence,items,photo_links,order_evidence\r\n";
const REASONS=["consent withdrawn","privacy","duplicate","fraud/spam","irrelevant","policy violation"];
function fieldsFor(row:AdminReview):ReviewFields{return {display_name:row.display_name,rating:String(row.rating),review_text:row.review_text,review_date:row.review_date,source:row.source,consent:String(row.consent),consent_evidence:row.consent_evidence,items:row.items.map(i=>i.product_id+"|"+i.quantity).join(";"),photo_links:(row.photo_links??[]).join(";"),order_evidence:row.order_evidence??""}}
function Stars({n}:{n:number}){return <span aria-label={`${n} out of 5 stars`} className={styles.stars}>{"★".repeat(Math.max(0,Math.min(5,n)))}{"☆".repeat(5-Math.max(0,Math.min(5,n)))}</span>}
function AdminPhoto({id}:{id:string}){
 const [url,setUrl]=useState<string|null>(null);
 useEffect(()=>{let alive=true;loadAdminReviewPhoto(id).then(value=>{if(alive)setUrl(value)}).catch(()=>{});return()=>{alive=false}},[id]);
 return url?<Image unoptimized width={112} height={112} src={url} alt="Review attachment"/>:<span>Photo unavailable</span>;
}
function ProductPicker({items,onChange}:{items:ReviewItem[];onChange:(items:ReviewItem[])=>void}){
 const [q,setQ]=useState(""),[results,setResults]=useState<ProductOption[]>([]),[error,setError]=useState("");
 useEffect(()=>{let alive=true;const timer=setTimeout(()=>{if(q.trim().length<2){if(alive)setResults([]);return;}searchReviewProducts(q).then(r=>{if(alive){setResults(r);setError("");}}).catch(()=>{if(alive)setError("Search unavailable. Try again.");});},250);return()=>{alive=false;clearTimeout(timer)}},[q]);
 return <div className={styles.field}><label>Purchased products (optional)<input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search by brand or product" aria-label="Search catalog products"/></label>
 {error&&<p role="alert">{error}</p>}{q.trim().length>=2&&<div className={styles.results}>{results.map(p=><button key={p.id} type="button" onClick={()=>{if(items.some(i=>i.product_id===p.id))onChange(items.map(i=>i.product_id===p.id?{...i,quantity:Math.min(999,i.quantity+1)}:i));else if(items.length<20)onChange([...items,{product_id:p.id,name:p.name,quantity:1}]);setQ("");}}>{p.name}</button>)}</div>}
 {items.map(i=><div className={styles.item} key={i.product_id}><span>{i.name}</span><button type="button" disabled={i.quantity<=1} aria-label={"Decrease "+i.name} onClick={()=>onChange(items.map(v=>v.product_id===i.product_id?{...v,quantity:Math.max(1,v.quantity-1)}:v))}>−</button><output aria-label="Quantity">{i.quantity}</output><button type="button" disabled={i.quantity>=999} aria-label={"Increase "+i.name} onClick={()=>onChange(items.map(v=>v.product_id===i.product_id?{...v,quantity:Math.min(999,v.quantity+1)}:v))}>+</button><button type="button" aria-label={"Remove "+i.name} onClick={()=>onChange(items.filter(v=>v.product_id!==i.product_id))}>×</button></div>)}
 </div>;
}

export function ReviewsManager({rows,page,hasMore}:{rows:AdminReview[];page:number;hasMore:boolean}){
 const router=useRouter();const [pending,start]=useTransition();const [notice,setNotice]=useState<Result|null>(null);
 const [mode,setMode]=useState<"new"|"edit"|"csv"|null>(null),[editing,setEditing]=useState<AdminReview|null>(null),[fields,setFields]=useState<ReviewFields>(EMPTY),[items,setItems]=useState<ReviewItem[]>([]),[reason,setReason]=useState("");
 const [sourcePreviews,setSourcePreviews]=useState<string[]>([]),[sourcePreviewError,setSourcePreviewError]=useState("");
 const [csv,setCsv]=useState(""),[preview,setPreview]=useState<CsvPreviewRow[]|null>(null),[csvReady,setCsvReady]=useState(false);
 const [status,setStatus]=useState("all"),[search,setSearch]=useState("");
 const [moderation,setModeration]=useState<{row:AdminReview;status:"draft"|"published"|"archived"}|null>(null),[category,setCategory]=useState(REASONS[0]),[moderationReason,setModerationReason]=useState("");
 const [redaction,setRedaction]=useState<AdminReview|null>(null),[redactExact,setRedactExact]=useState(""),[redactCategory,setRedactCategory]=useState("privacy"),[redactReason,setRedactReason]=useState("");
 const [photoReview,setPhotoReview]=useState<AdminReview|null>(null),[file,setFile]=useState<File|null>(null),[imageURL,setImageURL]=useState(""),[photoConsent,setPhotoConsent]=useState(""),[authorized,setAuthorized]=useState(false);
 useEffect(()=>()=>{if(imageURL)URL.revokeObjectURL(imageURL)},[imageURL]);
 function chooseFile(next:File|null){setFile(next);setImageURL(next?URL.createObjectURL(next):"");}
 function run(fn:()=>Promise<Result>,success?:()=>void){setNotice(null);start(async()=>{try{const result=await fn();setNotice(result);if(result.ok){success?.();router.refresh();}}catch{setNotice({ok:false,message:"Request failed. Please check your admin session and retry."});}})}
 function begin(row?:AdminReview){setSourcePreviews([]);setSourcePreviewError("");setEditing(row??null);setFields(row?fieldsFor(row):{...EMPTY});setItems(row?[...row.items]:[]);setReason("");setMode(row?"edit":"new");}
 function field(key:keyof ReviewFields,value:string){setFields(f=>({...f,[key]:value}));}
 function download(){const a=document.createElement("a");const url=URL.createObjectURL(new Blob([CSV_HEADER],{type:"text/csv;charset=utf-8"}));a.href=url;a.download="street-reviews-template.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),500);}
 function openPhotos(r:AdminReview){setPhotoReview(r);chooseFile(null);setAuthorized(false);setPhotoConsent("");}
 const chosenPhoto=photoReview?rows.find(r=>r.id===photoReview.id)??photoReview:null;
 const visible=rows.filter(r=>(status==="all"||r.status===status)&&[r.display_name,r.review_text,r.source].join(" ").toLowerCase().includes(search.toLowerCase()));
 return <section className={styles.root}>
  <div className={styles.heading}><div><h1>Store reviews</h1><p>Manage genuine, consented store-wide reviews. Nothing is published until reviewed and approved.</p></div><div className={styles.buttons}><button onClick={()=>{setMode("csv");setPreview(null);setCsvReady(false);}}>Import CSV</button><button className={styles.primary} onClick={()=>begin()}>Add review</button></div></div>
  <div className={styles.policy}>Only import authentic customer feedback you have permission to display. Ratings and original text are immutable. Redact private information or profanity with a visible marker. Never suppress reviews because of their rating or sentiment. Uploaded images require separate publication consent. Image URLs are retained as source references only; upload a cleared image to display it.</div>
  {notice&&<p role={notice.ok?"status":"alert"} className={notice.ok?styles.success:styles.error}>{notice.message}</p>}
  {mode==="new"||mode==="edit"?<div className={styles.card}><h2>{editing?"Edit review metadata":"New review draft"}</h2>
   <form onSubmit={e=>{e.preventDefault();run(()=>saveReviewDraft({...fields,items:items.map(i=>i.product_id+"|"+i.quantity).join(";")},editing?.id,reason),()=>setMode(null));}}>
    <div className={styles.grid}>
     <label>Display name<input required maxLength={100} value={fields.display_name} onChange={e=>field("display_name",e.target.value)}/></label>
     <label>Original stars<select disabled={!!editing} value={fields.rating} onChange={e=>field("rating",e.target.value)}>{[5,4,3,2,1].map(n=><option key={n}>{n}</option>)}</select></label>
     <label className={styles.wide}>Original review text<textarea required readOnly={!!editing} maxLength={5000} rows={4} value={fields.review_text} onChange={e=>field("review_text",e.target.value)}/></label>
     <label>Review date<input required type="date" value={fields.review_date} onChange={e=>field("review_date",e.target.value)}/></label>
     <label>Source / provenance<input required maxLength={500} value={fields.source} onChange={e=>field("source",e.target.value)}/></label>
     <label className={styles.check}><input type="checkbox" checked={fields.consent==="true"} onChange={e=>field("consent",String(e.target.checked))}/> Display consent is documented</label>
     <label>Consent evidence<input required maxLength={1000} value={fields.consent_evidence} onChange={e=>field("consent_evidence",e.target.value)} placeholder="Reference to permission record"/></label>
     <label className={styles.wide}>Order evidence (optional, private)<input maxLength={500} value={fields.order_evidence} onChange={e=>field("order_evidence",e.target.value)} placeholder="Internal reference, not payment or personal details"/></label>
    </div>
    <ProductPicker items={items} onChange={setItems}/>
    <label>Image source URLs (optional, private; separate with semicolons)<textarea value={fields.photo_links} onChange={e=>{field("photo_links",e.target.value);setSourcePreviews([]);setSourcePreviewError("");}} placeholder="https://…"/></label>
    <div className={styles.buttons}><button type="button" disabled={!fields.photo_links.trim()} onClick={()=>{try{setSourcePreviews(previewableReviewSources(fields.photo_links));setSourcePreviewError("");}catch{setSourcePreviewError("Enter up to four ordinary public HTTPS image URLs.");}}}>Preview external image links</button>{sourcePreviews.length>0&&<button type="button" onClick={()=>setSourcePreviews([])}>Hide previews</button>}</div><p className={styles.hint}>Clicking Preview connects your browser to those third-party hosts without sending the page referrer. Links stay private and are never published as shopper-facing hotlinks. Save a draft, then use Photos to upload cleared JPG, PNG or WebP files. Street’s server never fetches external review images.</p>{sourcePreviewError&&<p role="alert">{sourcePreviewError}</p>}{sourcePreviews.length>0&&<div className={styles.photos}>{sourcePreviews.map(url=><Image key={url} unoptimized width={112} height={112} src={url} alt="External source preview; not a published review photo" referrerPolicy="no-referrer"/>)}</div>}
    {editing&&<label>Metadata correction reason<input required value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>}
    <div className={styles.buttons}><button className={styles.primary} disabled={pending} type="submit">{editing?"Save metadata":"Save draft"}</button><button type="button" onClick={()=>setMode(null)}>Cancel</button></div>
   </form>
  </div>:null}
  {mode==="csv"&&<div className={styles.card}><h2>Import existing reviews</h2><div className={styles.template}><div><strong>Download CSV template</strong><p>Exact headers, no example reviews. Required: display_name, rating (1–5), review_text, review_date (YYYY-MM-DD), source, consent (true), consent_evidence. Optional: items (product UUID|2;other UUID|1), photo_links (HTTPS URLs separated by semicolons), order_evidence. Up to 200 rows and 512 KB.</p></div><button className={styles.primary} onClick={download}>Download CSV template</button></div>
   <label>Choose CSV file<input type="file" accept=".csv,text/csv" onChange={async e=>{const f=e.target.files?.[0];if(f){if(f.size>512000){setNotice({ok:false,message:"CSV must be at most 512 KB."});return;}setCsv(await f.text());setPreview(null);setCsvReady(false);}}}/></label>
   <label>CSV content<textarea rows={6} value={csv} onChange={e=>{setCsv(e.target.value);setPreview(null);setCsvReady(false);}}/></label>
   <div className={styles.buttons}><button disabled={pending||!csv} onClick={()=>{setPreview(null);setCsvReady(false);start(async()=>{try{const r=await previewReviewCsv(csv);setNotice({ok:r.ok,message:r.message});setPreview(r.rows);setCsvReady(r.ok&&r.rows.some(x=>x.valid));}catch{setNotice({ok:false,message:"CSV preview failed."});}})}}>Preview import</button><button className={styles.primary} disabled={pending||!csvReady} onClick={()=>run(()=>importReviewCsv(csv),()=>{setCsv("");setPreview(null);setCsvReady(false);setMode(null);})}>Import valid drafts</button><button onClick={()=>setMode(null)}>Cancel</button></div>
   {preview&&<div className={styles.table}><table><thead><tr><th>Line</th><th>Display name</th><th>Validation</th></tr></thead><tbody>{preview.map(r=><tr key={r.line}><td>{r.line}</td><td>{r.name}</td><td>{r.message}</td></tr>)}</tbody></table></div>}
  </div>}
  {moderation&&<div className={styles.card}><h2>Change status: {moderation.status}</h2><p>{moderation.row.display_name} · <Stars n={moderation.row.rating}/></p>
   {(moderation.status==="archived"||moderation.row.status==="published"&&moderation.status==="draft")&&<label>Allowed reason<select value={category} onChange={e=>setCategory(e.target.value)}>{REASONS.map(r=><option key={r}>{r}</option>)}</select></label>}
   <label>Reason / evidence<textarea required value={moderationReason} onChange={e=>setModerationReason(e.target.value)} maxLength={500}/></label>
   <div className={styles.buttons}><button className={styles.primary} disabled={pending||!moderationReason.trim()} onClick={()=>run(()=>moderateReview(moderation.row.id,moderation.status,(moderation.status==="archived"||moderation.row.status==="published"&&moderation.status==="draft"?category+": ":"")+moderationReason),()=>setModeration(null))}>Confirm {moderation.status}</button><button onClick={()=>setModeration(null)}>Cancel</button></div>
  </div>}
  {redaction&&<div className={styles.card}><h2>Redact private information or profanity</h2><p>Exact matching text will become [redacted]. The rating, original text, and audit are retained. Do not redact criticism or change sentiment.</p><blockquote>{redaction.review_text}</blockquote><label>Exact text to redact<input value={redactExact} onChange={e=>setRedactExact(e.target.value)}/></label><label>Reason<select value={redactCategory} onChange={e=>setRedactCategory(e.target.value)}><option value="privacy">Private information</option><option value="profanity">Profanity</option></select></label><label>Explanation<input value={redactReason} onChange={e=>setRedactReason(e.target.value)}/></label><div className={styles.buttons}><button className={styles.primary} disabled={pending||!redactExact.trim()||!redactReason.trim()} onClick={()=>run(()=>redactReviewText(redaction.id,redactExact,redactCategory+": "+redactReason),()=>setRedaction(null))}>Save redaction</button><button onClick={()=>setRedaction(null)}>Cancel</button></div></div>}
  {chosenPhoto&&<div className={styles.card}><h2>Photos: {chosenPhoto.display_name}</h2><p>Private, safely processed images. Upload only with separate permission to display each image. Max 4 images, each at most 600 KB.</p>
    <div className={styles.photos}>{chosenPhoto.photos.map(p=><div key={p.id}><AdminPhoto key={p.id} id={p.id}/><button disabled={pending} onClick={()=>{const why=window.prompt("Reason to remove this photo (privacy, withdrawn consent, or other policy reason)");if(why?.trim())run(()=>deleteReviewPhoto(chosenPhoto.id,p.id,why));}}>Remove photo</button></div>)}</div>
    <label className={styles.check}><input type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/> I confirm the photo is safe and cleared for public display.</label>
    <label>Photo publication consent evidence<input required value={photoConsent} onChange={e=>setPhotoConsent(e.target.value)} maxLength={1000}/></label>
    <label>Choose image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const next=e.target.files?.[0]??null;if(next&&(next.size>600000||!["image/jpeg","image/png","image/webp"].includes(next.type))){setNotice({ok:false,message:"Choose JPG, PNG or WebP under 600 KB."});chooseFile(null);return;}chooseFile(next);}}/></label>
    {imageURL&&<div className={styles.photos}><Image unoptimized width={112} height={112} src={imageURL} alt="Selected local image preview"/></div>}
    <div className={styles.buttons}><button className={styles.primary} disabled={pending||!file||!authorized||!photoConsent.trim()||chosenPhoto.photos.length>=4} onClick={()=>{const fd=new FormData();fd.set("photo",file!);fd.set("id",chosenPhoto.id);fd.set("photoConsent",photoConsent);fd.set("authorized","yes");run(()=>uploadReviewPhoto(fd),()=>{chooseFile(null);setAuthorized(false);setPhotoConsent("");});}}>Save photo</button><button onClick={()=>setPhotoReview(null)}>Close</button></div>
  </div>}
  <div className={styles.card}><div className={styles.filter}><input aria-label="Search reviews on this page" placeholder="Search this page" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Review status" value={status} onChange={e=>setStatus(e.target.value)}>{["all","draft","published","archived"].map(s=><option key={s}>{s}</option>)}</select></div>
    {!visible.length?<div className={styles.empty}>{rows.length?"No matching reviews on this page.":"No reviews yet. Add or import genuine, consented customer reviews to start."}</div>:<div className={styles.table}><table><thead><tr><th>Reviewer</th><th>Rating and feedback</th><th>Source / date</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visible.map(r=><tr key={r.id}><td><strong>{r.display_name}</strong><br/><small>{r.items.reduce((n,i)=>n+i.quantity,0)} items</small></td><td><Stars n={r.rating}/><p className={styles.reviewText}>{r.review_text}</p><small>{r.photos.length} photos</small></td><td>{r.source}<br/><small>{r.review_date}</small></td><td><span className={styles.status}>{r.status}</span></td><td><div className={styles.rowActions}><button onClick={()=>begin(r)}>Edit metadata</button><button onClick={()=>openPhotos(r)}>Photos</button><button onClick={()=>{setRedaction(r);setRedactExact("");setRedactReason("");}}>Redact text</button><button onClick={()=>{setModeration({row:r,status:r.status==="published"?"draft":r.status==="archived"?"draft":"published"});setModerationReason("");}}>{r.status==="published"?"Unpublish":r.status==="archived"?"Restore draft":"Publish"}</button>{r.status!=="archived"&&<button onClick={()=>{setModeration({row:r,status:"archived"});setModerationReason("");}}>Archive</button>}</div><details><summary>Audit & original</summary><p>Original {r.original_rating} stars: {r.original_text}</p><p>Consent evidence: {r.consent_evidence}</p>{r.order_evidence&&<p>Order evidence: {r.order_evidence}</p>}<p>Image source links: {(r.photo_links??[]).join(", ")||"None"}</p>{r.audit.map((a,i)=><p key={i}>{a.created_at} · {a.action} · {a.actor} · {a.reason}</p>)}</details></td></tr>)}</tbody></table></div>}
    <nav className={styles.buttons} aria-label="Reviews pages">{page>1&&<button onClick={()=>router.push("/admin/reviews?page="+(page-1))}>Previous</button>}<span>Page {page}</span>{hasMore&&<button onClick={()=>router.push("/admin/reviews?page="+(page+1))}>Next</button>}</nav>
  </div>
 </section>
}
