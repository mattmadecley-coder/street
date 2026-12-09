"use server";

import { after } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { createBrandDraft, findBrandByDomain, syncSingleBrand, setBrandCatalogEnabled, getBrandBySlug } from "@/lib/catalog-store";
import { runClassificationWorkerBatch } from "@/lib/classification-recovery";
import { triggerClassificationDrain } from "@/lib/classification-trigger";
import { findBrandLogo } from "@/lib/brand-logo-finder";
import { refreshBrandContact } from "@/lib/brand-contact-finder";
import { uploadSiteAsset } from "@/lib/supabase-storage";
import { supabaseRest, CATALOG_CACHE_TAG, CATALOG_REVALIDATE_SECONDS } from "@/lib/supabase-rest";
import { slugify, slugFromUrl } from "@/lib/slug";
import { cleanHttpsUrl } from "@/lib/admin-input";
import { actorOf, requirePermission } from "@/lib/admin-guard";
import { recordAudit } from "@/lib/audit";

function tryParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Step 1: create the brand row from a store URL (+ optional name), after checking no existing brand already has this domain. */
export async function startBrandOnboarding(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const rawUrl = String(formData.get("store_url") ?? "").trim();
  const rawName = String(formData.get("name") ?? "").trim();

  let storeUrlInput = rawUrl;
  if (storeUrlInput && !/^https?:\/\//i.test(storeUrlInput)) storeUrlInput = `https://${storeUrlInput}`;
  const parsed = storeUrlInput ? tryParseUrl(storeUrlInput) : null;
  if (!parsed) {
    redirect(`/admin/brands/new?error=${encodeURIComponent("Enter a valid store URL.")}`);
    return;
  }
  const storeUrl = parsed.toString();

  const existing = await findBrandByDomain(storeUrl);
  if (existing) {
    redirect(`/admin/brands/new?error=${encodeURIComponent(`${existing.name} is already in Street's catalog (same domain: ${new URL(existing.storeUrl).hostname.replace(/^www\./, "")}).`)}`);
    return;
  }

  const derived = slugFromUrl(storeUrl);
  const name = rawName || derived?.name || "New brand";
  const baseSlug = (rawName ? slugify(rawName) : derived?.slug) || `brand-${Date.now()}`;

  let slug = baseSlug;
  let attempt = 1;
  while (await getBrandBySlug(slug)) {
    attempt += 1;
    slug = `${baseSlug}-${attempt}`;
  }

  try {
    await createBrandDraft({ slug, name, storeUrl });
  } catch (error) {
    // Extremely rare: two submissions for the same domain raced past the
    // findBrandByDomain check above and both got this far. The database's
    // brands_active_store_domain_key constraint is the backstop -- surface
    // its friendly message the same way the normal duplicate check does.
    if (error instanceof Error && !error.message.startsWith("NEXT_REDIRECT")) {
      redirect(`/admin/brands/new?error=${encodeURIComponent(error.message)}`);
      return;
    }
    throw error;
  }
  await recordAudit(actorOf(actor), { action: "brand.onboard_start", summary: `Started onboarding ${name}`, targetType: "brand", targetId: slug, details: { storeUrl } });
  redirect(`/admin/brands/new?step=logo&slug=${encodeURIComponent(slug)}`);
}

/** Step 2a: run the (heuristic, then AI-fallback) logo finder and show the result for approval. */
export async function runLogoFinder(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const slug = String(formData.get("slug") ?? "");
  const brand = await getBrandBySlug(slug);
  if (!brand) {
    redirect("/admin/brands/new");
    return;
  }
  const candidate = await findBrandLogo(brand.storeUrl);
  const params = new URLSearchParams({ step: "logo", slug });
  if (candidate) {
    params.set("candidate", candidate.url);
    params.set("source", candidate.source);
  } else {
    params.set("notfound", "1");
  }
  redirect(`/admin/brands/new?${params.toString()}`);
}

/** Step 2b: admin approved the found candidate. */
export async function approveLogo(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const slug = String(formData.get("slug") ?? "");
  const candidate = cleanHttpsUrl(String(formData.get("candidate") ?? ""), "Logo URL");
  const logoInvert = formData.get("logo_invert") === "on";
  if (slug && candidate) {
    await supabaseRest(`brands?slug=eq.${encodeURIComponent(slug)}`, { method: "PATCH", body: { logo_url: candidate, logo_invert: logoInvert }, prefer: "return=minimal" });
  }
  await recordAudit(actorOf(actor), { action: "brand.logo_set", summary: `Set the logo for ${slug}`, targetType: "brand", targetId: slug, details: { logo: candidate, invert: logoInvert } });
  redirect(`/admin/brands/new?step=import&slug=${encodeURIComponent(slug)}`);
}

/** Step 2c: admin rejected the candidate (or none was found) and provided their own URL/upload. */
export async function saveManualLogo(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const slug = String(formData.get("slug") ?? "");
  const logoUrlInput = cleanHttpsUrl(String(formData.get("logo_url") ?? ""), "Logo URL");
  const logoFile = formData.get("logo_file");
  const logoInvert = formData.get("logo_invert") === "on";

  let logoUrl = logoUrlInput || null;
  if (logoFile instanceof File && logoFile.size > 0) logoUrl = await uploadSiteAsset(logoFile, `brand-logos/${slug}`);
  if (slug && logoUrl) {
    await supabaseRest(`brands?slug=eq.${encodeURIComponent(slug)}`, { method: "PATCH", body: { logo_url: logoUrl, logo_invert: logoInvert }, prefer: "return=minimal" });
  }
  await recordAudit(actorOf(actor), { action: "brand.logo_set", summary: `Uploaded or pasted a logo for ${slug}`, targetType: "brand", targetId: slug, details: { logo: logoUrl, invert: logoInvert } });
  redirect(`/admin/brands/new?step=import&slug=${encodeURIComponent(slug)}`);
}

export async function skipLogo(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const slug = String(formData.get("slug") ?? "");
  redirect(`/admin/brands/new?step=import&slug=${encodeURIComponent(slug)}`);
}

/** Import the catalog, then start the single global classification drain. */
export async function runImport(formData: FormData) {
  const actor = await requirePermission("catalog.write");
  const slug = String(formData.get("slug") ?? "");
  const brand = await getBrandBySlug(slug);
  if (!brand) {
    redirect("/admin/brands/new");
    return;
  }

  await setBrandCatalogEnabled(slug, true);

  // Look up the brand's public contact email for the daily brand reports.
  after(() => refreshBrandContact({ slug, storeUrl: brand.storeUrl }).then(() => undefined).catch((error) => console.error("Street contact finder failed", slug, error)));

  after(async () => {
    const result = await syncSingleBrand(brand);
    if (!result.ok) return;
    revalidateTag(CATALOG_CACHE_TAG, { expire: CATALOG_REVALIDATE_SECONDS });

    // Drain the global oldest-first queue, not only the newly added brand. This
    // keeps earlier products moving even when brands are added back-to-back.
    const triggered = await triggerClassificationDrain();
    if (triggered) return;

    // Local-development fallback when no public deployment origin exists.
    const deadline = Date.now() + 42_000;
    while (Date.now() < deadline) {
      const batch = await runClassificationWorkerBatch(8, slug);
      if (batch.busy || !batch.results.length) break;
      revalidateTag(CATALOG_CACHE_TAG, { expire: CATALOG_REVALIDATE_SECONDS });
      if (batch.found < batch.limit) break;
    }
  });

  await recordAudit(actorOf(actor), { action: "brand.import", summary: `Started the catalog import for ${brand.name}`, targetType: "brand", targetId: slug });
  revalidatePath("/admin/brands");
  redirect(`/admin/brands?justAdded=${encodeURIComponent(slug)}`);
}

/** Manual admin batches use the same singleton lease as the automatic worker. */
export async function classifyBatchAction(brandSlug: string) {
  const actor = await requirePermission("catalog.write");
  const result = await runClassificationWorkerBatch(8, brandSlug);
  if (result.results.length) revalidateTag(CATALOG_CACHE_TAG, { expire: CATALOG_REVALIDATE_SECONDS });
  return result;
}
