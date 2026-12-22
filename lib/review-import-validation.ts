// Shared pure form/CSV validation. No database or network access here.
import { createHash } from "node:crypto";
import type { ReviewInput, ReviewItem } from "./store-reviews";

import { parseReviewCsvRows, REVIEW_CSV_COLUMNS, type ReviewFields } from "./review-csv-batches";
export { REVIEW_CSV_COLUMNS, type ReviewFields } from "./review-csv-batches";
export const REVIEW_CSV_TEMPLATE = REVIEW_CSV_COLUMNS.join(",") + "\r\n";
export const MAX_CSV_ROWS = 200;
export const MAX_CSV_BYTES = 512_000;
const MAX_ITEMS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const blankReviewFields = (): ReviewFields => Object.fromEntries(REVIEW_CSV_COLUMNS.map(k => [k,""])) as ReviewFields;
export function textField(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== "string") throw new Error(label + " is invalid.");
  const t = value.trim();
  if ((required && !t) || t.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)) throw new Error(label + " is required and must be at most " + max + " characters." );
  return t;
}
export function cleanReviewId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error("Invalid review or product ID.");
  return value.toLowerCase();
}
function cleanDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Review date must be YYYY-MM-DD.");
  const d = new Date(value+"T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value || value > new Date().toISOString().slice(0,10)) throw new Error("Review date is invalid or in the future.");
  return value;
}
export function validateReviewItems(value: string): ReviewItem[] {
  if (!value.trim()) return [];
  const raw = value.split(";");
  if (raw.length > MAX_ITEMS) throw new Error("At most 20 purchased items.");
  const seen = new Set<string>();
  return raw.map(s => {
    const parts = s.split("|");
    if (parts.length !== 2) throw new Error("Items must be product UUID|quantity, separated by semicolons.");
    const id = cleanReviewId(parts[0].trim());
    if (seen.has(id)) throw new Error("Duplicate product; combine quantities.");
    seen.add(id);
    if (!/^[1-9]\d{0,2}$/.test(parts[1].trim())) throw new Error("Quantity must be a whole number from 1 to 999.");
    return {product_id:id,name:"",quantity:Number(parts[1])};
  });
}
export function validatePhotoLinks(value: string): string[] {
  if (!value.trim()) return [];
  const links = value.split(";").map(x => x.trim());
  if (links.length > 4) throw new Error("At most four image source links.");
  return links.map(link => {
    if (link.length > 2048 || /\s/.test(link)) throw new Error("Invalid image source URL.");
    let url: URL; try { url = new URL(link); } catch { throw new Error("Image source links must be HTTPS URLs."); }
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname || url.hostname === "localhost" || url.hostname.endsWith(".local") || !url.hostname.includes(".") || /^[\d.]+$/.test(url.hostname)) throw new Error("Image source links must be public HTTPS URLs.");
    return url.href;
  });
}
export function validateReviewFields(fields: ReviewFields, allowRevocation=false): ReviewInput {
  if (!/^[1-5]$/.test(fields.rating.trim())) throw new Error("Rating must be an integer from 1 to 5.");
  const consent=fields.consent.trim().toLowerCase();
  if (consent !== "true" && !(allowRevocation && consent==="false")) throw new Error("Documented display consent is required.");
  return {
    display_name: textField(fields.display_name,"Display name",100),
    rating:Number(fields.rating),
    review_text:textField(fields.review_text,"Original review",5000),
    review_date:cleanDate(fields.review_date.trim()),
    source:textField(fields.source,"Source / provenance",500),
    consent:consent==="true",
    consent_evidence:textField(fields.consent_evidence,"Consent evidence",1000),
    items:validateReviewItems(fields.items),
    photo_links:validatePhotoLinks(fields.photo_links),
    order_evidence:textField(fields.order_evidence,"Order evidence",500,false),
  };
}
// Cosmetic spaces/case normalized; identity input should be immutable after ingest.
export function reviewDuplicateKey(input: ReviewInput): string {
  return createHash("sha256").update([input.source,input.display_name,input.review_date,input.rating,input.review_text].map(x=>String(x).trim().replace(/\s+/g," ").toLowerCase()).join("\u001f")).digest("hex");
}
export function parseReviewCsv(input: string): { line: number; fields: ReviewFields | null; error?: string }[] {
 const {header,rows}=parseReviewCsvRows(input,MAX_CSV_ROWS,MAX_CSV_BYTES);
 return rows.map(r=>r.values.length!==header.length?{line:r.line,fields:null,error:"Wrong number of columns."}:{line:r.line,fields:Object.fromEntries(header.map((c,i)=>[c,r.values[i]])) as ReviewFields});
}
