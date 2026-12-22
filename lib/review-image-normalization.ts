import sharp from "sharp";
import { detectImageType } from "./admin-input";

export const MAX_REVIEW_IMAGE = 600_000;
export async function normalizeReviewImage(file: File): Promise<{base64:string;mime:"image/webp"}> {
  if (!file.size || file.size > MAX_REVIEW_IMAGE) throw new Error("Select a JPG, PNG or WebP image up to 600 KB.");
  const bytes=Buffer.from(await file.arrayBuffer());
  const detected=detectImageType(bytes);
  if(!detected || detected.mime==="image/gif" || (file.type && file.type!==detected.mime)) throw new Error("The file is not a supported JPG, PNG or WebP image.");
  // Decode fully, reject animated/multi-page images, bound decompressed pixels and
  // strip metadata by re-encoding. Nothing ever fetches the source URL.
  try {
    const source=sharp(bytes,{failOn:"warning",limitInputPixels:12_000_000,animated:false});
    const meta=await source.metadata();
    if(!meta.width||!meta.height||(meta.pages??1)!==1||meta.width*meta.height>12_000_000) throw new Error("Invalid image dimensions or animation.");
    const normalized=await source.rotate().resize({width:1200,height:1200,fit:"inside",withoutEnlargement:true}).webp({quality:82}).toBuffer();
    if(normalized.length>MAX_REVIEW_IMAGE) throw new Error("The processed image exceeds 600 KB.");
    return {base64:normalized.toString("base64"),mime:"image/webp"};
  } catch { throw new Error("Unable to decode the image safely. Select an ordinary JPG, PNG or WebP under 600 KB."); }
}
