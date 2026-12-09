// Uploads admin-provided images (brand logos, homepage hero image) to the
// public "site-assets" Supabase Storage bucket (see
// supabase/migrations/0008_site_assets_storage_bucket.sql) and returns the
// public URL. Used from admin server actions, which receive a File via
// FormData.

function getConfig() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !serviceKey) return null;
  const url = rawUrl.trim().replace(/\/$/, "").replace(/\/rest\/v1$/i, "");
  return { url, serviceKey };
}

import { AdminInputError, detectImageType, safeFileStem, safeStoragePrefix } from "@/lib/admin-input";

export async function uploadSiteAsset(file: File, pathPrefix: string): Promise<string> {
  const config = getConfig();
  if (!config) throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  if (!file.size) throw new Error("No file was uploaded.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Images must be 8MB or smaller.");

  const bytes = await file.arrayBuffer();
  // The browser-supplied type and file name are not trusted: the bytes decide what this is, and only
  // plain images are stored (an SVG or HTML file in a public bucket would be served as active content).
  const detected = detectImageType(new Uint8Array(bytes));
  if (!detected) throw new AdminInputError("Upload a PNG, JPEG, WebP or GIF image.");

  const path = `${safeStoragePrefix(pathPrefix)}/${Date.now()}-${safeFileStem(file.name)}.${detected.ext}`;

  const response = await fetch(`${config.url}/storage/v1/object/site-assets/${path}`, {
    method: "POST",
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      "Content-Type": detected.mime,
      "x-upsert": "true",
      "Cache-Control": "31536000",
    },
    body: bytes,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Image upload failed (${response.status}): ${text || "unknown error"}`);
  }

  return `${config.url}/storage/v1/object/public/site-assets/${path}`;
}
