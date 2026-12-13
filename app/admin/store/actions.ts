"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { sandboxTaxReady } from "@/lib/stripe-tax";
import { after } from "next/server";
import { actorOf, requirePermission } from "@/lib/admin-guard";
import {
  describeSettingsChange, parseBrandSellingForm, parsePriceOverride, parseProductShippingForm, parseStoreSettingsForm, repriceBrandsUsingStoreMarkup, saveBrandSelling, saveProductShipping, savePriceOverride, saveStoreSettings, stopSellingBrands,
} from "@/lib/admin-commerce";
import { recordAudit } from "@/lib/audit";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { CATALOG_CACHE_TAG, CATALOG_REVALIDATE_SECONDS } from "@/lib/supabase-rest";

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");

/** Only ever send the person back to one of the Store pages. */
function safeReturn(raw: string, fallback: string): string {
  return /^\/admin\/store(\/(brands|prices))?(\?[a-zA-Z0-9=&_%.\-+]*)?$/.test(raw) ? raw : fallback;
}

function back(formData: FormData, fallback: string, ok: boolean, message: string): never {
  const [path, query = ""] = safeReturn(text(formData, "return"), fallback).split("?");
  const params = new URLSearchParams(query);
  params.delete("notice");
  params.delete("error");
  params.set(ok ? "notice" : "error", message);
  redirect(`${path}?${params.toString()}`);
}

const refreshCatalog = () => revalidateTag(CATALOG_CACHE_TAG, { expire: CATALOG_REVALIDATE_SECONDS });

export async function saveStoreSettingsAction(formData: FormData) {
  const principal = await requirePermission("commerce.write");
  const actor = actorOf(principal);
  const parsed = parseStoreSettingsForm(formData);
  if (!parsed.ok) back(formData, "/admin/store", false, parsed.message);
  const before = await getCommerceSettings({ fresh: true });
  if (parsed.value.taxMode === "stripe" && !(await sandboxTaxReady().catch(() => false))) {
    back(formData, "/admin/store", false, "Check Stripe test keys, business address, tax registration and STREET_PRODUCT_TAX_CODE before turning on tax.");
  }
  const { markupChanged } = await saveStoreSettings(parsed.value);
  const changes = describeSettingsChange(before, parsed.value);
  await recordAudit(actor, {
    action: "store.settings_saved",
    targetType: "store",
    summary: changes.length ? `Changed store settings: ${changes.join(", ")}` : "Saved store settings (nothing changed)",
    details: { changes },
  });
  if (markupChanged) {
    // Re-pricing every brand takes a little while, so it runs after the page has already answered.
    after(async () => {
      try {
        await repriceBrandsUsingStoreMarkup();
        refreshCatalog();
      } catch (error) {
        console.error("Street re-price after markup change failed", error);
      }
    });
  }
  refreshCatalog();
  revalidatePath("/admin/store");
  back(formData, "/admin/store", true, markupChanged ? "Saved. New prices are being applied now and will be on the site within a minute or two." : "Saved.");
}

export async function saveBrandSellingAction(formData: FormData) {
  const principal = await requirePermission("commerce.write");
  const actor = actorOf(principal);
  const brandId = text(formData, "brandId");
  const parsed = parseBrandSellingForm(formData);
  if (!parsed.ok) back(formData, "/admin/store/brands", false, parsed.message);
  const result = await saveBrandSelling(brandId, parsed.value);
  await recordAudit(actor, {
    action: "store.brand_selling_saved",
    targetType: "brand",
    targetId: brandId,
    summary: `Changed selling rules for ${text(formData, "brandName") || "a brand"}${result.ok ? "" : " (did not go through)"}`,
    details: { markupPct: parsed.value.markupPct, resaleEnabled: parsed.value.resaleEnabled, flatRateCents: parsed.value.flatRateCents, countries: parsed.value.shipCountries, daysMin: parsed.value.shipDaysMin, daysMax: parsed.value.shipDaysMax },
  });
  if (result.ok) refreshCatalog();
  revalidatePath("/admin/store/brands");
  back(formData, "/admin/store/brands", result.ok, result.message);
}

/** One click on the "closed or broken stores" panel: switch every ticked brand off for sale. */
export async function stopSellingBrandsAction(formData: FormData) {
  const principal = await requirePermission("commerce.write");
  const actor = actorOf(principal);
  const ids = formData.getAll("brandId").map(String);
  const names = await stopSellingBrands(ids);
  if (!names.length) back(formData, "/admin/store/brands", false, "Tick at least one brand first.");
  await recordAudit(actor, {
    action: "store.brands_stopped",
    targetType: "store",
    summary: `Stopped selling ${names.length} brand${names.length === 1 ? "" : "s"}: ${names.join(", ").slice(0, 300)}`,
    details: { brandIds: ids.slice(0, 200) },
  });
  refreshCatalog();
  revalidatePath("/admin/store/brands");
  revalidatePath("/brands");
  back(formData, "/admin/store/brands", true, `Stopped selling ${names.length} brand${names.length === 1 ? "" : "s"}. They are hidden from the shop now. Turn one back on below any time.`);
}

export async function savePriceOverrideAction(formData: FormData) {
  const principal = await requirePermission("commerce.write");
  const actor = actorOf(principal);
  const productId = text(formData, "productId");
  const parsed = parsePriceOverride(formData.get("price"));
  if (!parsed.ok) back(formData, "/admin/store/prices", false, parsed.message);
  const result = await savePriceOverride(productId, parsed.value);
  await recordAudit(actor, {
    action: "store.price_override_saved",
    targetType: "product",
    targetId: productId,
    summary: `${parsed.value === null ? "Cleared the set price on" : `Set the price to $${parsed.value.toFixed(2)} on`} ${text(formData, "productTitle").slice(0, 80) || "a product"}${result.ok ? "" : " (did not go through)"}`,
    details: { price: parsed.value },
  });
  if (result.ok) refreshCatalog();
  revalidatePath("/admin/store/prices");
  back(formData, "/admin/store/prices", result.ok, result.message);
}

export async function saveProductShippingAction(formData: FormData) {
  const principal = await requirePermission("commerce.write");
  const actor = actorOf(principal);
  const productId = text(formData, "productId");
  const parsed = parseProductShippingForm(formData);
  if (!parsed.ok) back(formData, "/admin/store/prices", false, parsed.message);
  const result = await saveProductShipping(productId, parsed.value);
  await recordAudit(actor, {
    action: "store.product_shipping_saved",
    targetType: "product",
    targetId: productId,
    summary: `${parsed.value.mode === "auto" ? "Set shipping back to automatic on" : `Set shipping to ${parsed.value.type.replace(/_/g, " ")} on`} ${text(formData, "productTitle").slice(0, 80) || "a product"}${result.ok ? "" : " (did not go through)"}`,
    details: parsed.value,
  });
  if (result.ok) refreshCatalog();
  revalidatePath("/admin/store/prices");
  back(formData, "/admin/store/prices", result.ok, result.message);
}