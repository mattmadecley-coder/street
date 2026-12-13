// The exporter and storefront must derive the same path without changing catalog records.
export function backupPath(source: string) {
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.hostname !== "cdn.shopify.com" || url.username || url.password || url.port || url.hash ||
        !url.pathname.startsWith("/s/files/") || !/\.(jpe?g|png|webp|avif)$/i.test(url.pathname)) return null;
    // Shopify versions distinguish updated files. Never export signed URLs or query credentials.
    for (const key of url.searchParams.keys()) if (key !== "v" || !/^\d+$/.test(url.searchParams.get(key) ?? "")) return null;
    const encoded = btoa(url.href).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (encoded.length > 900) return null;
    return "street-v1/" + encoded.match(/.{1,100}/g)?.join("/") + ".webp";
  } catch {
    return null;
  }
}
