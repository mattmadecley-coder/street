import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {blankReviewFields,parseReviewCsv,REVIEW_CSV_TEMPLATE,validateReviewFields,reviewDuplicateKey,validatePhotoLinks} from "../lib/review-import-validation";
import {normalizeReviewImage} from "../lib/review-image-normalization";
const base={...blankReviewFields(),display_name:"Synthetic fixture",rating:"4",review_text:"Test text, comma and \"quote\"",review_date:"2026-01-01",source:"Local test source",consent:"true",consent_evidence:"Local test evidence",items:"123e4567-e89b-12d3-a456-426614174000|2"};
test("valid input and canonical duplicate key",()=>{const a=validateReviewFields(base);assert.equal(a.rating,4);assert.equal(a.items[0].quantity,2);assert.equal(reviewDuplicateKey(a),reviewDuplicateKey({...a,display_name:"  SYNTHETIC  fixture "}));});
test("reject absent consent or provenance, invalid stars and date and product IDs",()=>{
 for(const patch of [{consent:"false"},{source:""},{consent_evidence:""},{rating:"6"},{rating:"4.5"},{review_date:"2026-02-31"},{items:"not-id|2"},{items:"123e4567-e89b-12d3-a456-426614174000|0"},{items:"123e4567-e89b-12d3-a456-426614174000|1;123e4567-e89b-12d3-a456-426614174000|2"}])assert.throws(()=>validateReviewFields({...base,...patch}));
});
test("existing review consent can be revoked but drafts still require consent",()=>{assert.equal(validateReviewFields({...base,consent:"false"},true).consent,false);assert.throws(()=>validateReviewFields({...base,consent:"false"}));});
test("CSV exact header, escaped quotes, embedded newline, invalid row shape",()=>{
 const data=Object.values({...base,review_text:"line 1\nline 2 \"quote\""}).map(s=>'"'+s.replaceAll('"','""')+'"').join(",");
 const rows=parseReviewCsv(REVIEW_CSV_TEMPLATE+data+"\r\nwrong,column");
 assert.equal(rows[0].fields?.review_text,"line 1\nline 2 \"quote\"");
 assert.equal(rows[1].error,"Wrong number of columns.");
 assert.throws(()=>parseReviewCsv("name,rating\nexample,4"));
 assert.throws(()=>parseReviewCsv(REVIEW_CSV_TEMPLATE+'"unterminated'));
});
test("source image URLs are HTTPS-only and bounded",()=>{assert.equal(validatePhotoLinks("https://example.test/a.png")[0],"https://example.test/a.png");for(const value of ["http://example.test/a","data:image/png;base64,abc","javascript:alert(1)","https://u:p@example.test/a","https://127.0.0.1/a","https://localhost/a"])assert.throws(()=>validatePhotoLinks(value));});
test("actual image normalization strips metadata and reencodes allowed formats",async()=>{
 const synthetic={create:{width:24,height:24,channels:3 as const,background:"#abcdef"}};
 for(const type of ["png","jpeg","webp"] as const){
  const bytes=await sharp(synthetic)[type]().withMetadata().toBuffer();
  const normalized=await normalizeReviewImage(new File([new Uint8Array(bytes)],"synthetic."+type,{type:"image/"+type}));
  const output=await sharp(Buffer.from(normalized.base64,"base64")).metadata();
  assert.equal(normalized.mime,"image/webp");assert.equal(output.format,"webp");assert.equal(output.exif,undefined);assert.equal(output.width,24);
 }
 await assert.rejects(normalizeReviewImage(new File([new Uint8Array(600001)],"large.png",{type:"image/png"})));
 await assert.rejects(normalizeReviewImage(new File(["<svg></svg>"],"fake.png",{type:"image/png"})));
 await assert.rejects(normalizeReviewImage(new File([new Uint8Array([137,80,78,71,13,10,26,10])],"broken.png",{type:"image/png"})));
 const png=await sharp(synthetic).png().toBuffer();
 await assert.rejects(normalizeReviewImage(new File([new Uint8Array(png)],"fake.jpg",{type:"image/jpeg"})));
});

test("explicit browser-only source preview validates public HTTPS references", async()=>{
 const {previewableReviewSources}=await import("../lib/review-source-preview");
 assert.deepEqual(previewableReviewSources("https://cdn.shopify.com/s/image.jpg"),["https://cdn.shopify.com/s/image.jpg"]);
 for(const url of ["http://example.com/a","https://user:pass@cdn.shopify.com/a","https://127.0.0.1/a","https://server.internal/a","https://cdn.shopify.com:1234/a","https://[::1]/a","https://localhost/a"])assert.throws(()=>previewableReviewSources(url));
});
