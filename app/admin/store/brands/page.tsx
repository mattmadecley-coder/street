import { redirect } from "next/navigation";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, EmptyState, PageHeader, Tabs } from "@/components/admin/ui";
import { SubmitButton } from "@/components/admin/submit-button";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { supabaseRest } from "@/lib/supabase-rest";
import { saveBrandSellingAction, stopSellingBrandsAction } from "../actions";
import { brandsToStopSelling } from "@/lib/admin-commerce";
import { getBrandSyncStatuses } from "@/lib/catalog-store";
import { STORE_TABS } from "../tabs";
import o from "@/app/admin/orders/orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Store brands" };

type BrandRow = {
  id: string; slug: string; name: string; store_url: string | null; product_count: number | null; markup_pct: number | string | null; resale_enabled: boolean | null;
  ship_flat_rate_cents: number | null; ship_flat_rate_name: string | null; ship_countries: string[] | null; ship_from_country: string | null;
  ship_days_min: number | null; ship_days_max: number | null; resale_note: string | null;
};

const COLUMNS = "id,slug,name,store_url,product_count,markup_pct,resale_enabled,ship_flat_rate_cents,ship_flat_rate_name,ship_countries,ship_from_country,ship_days_min,ship_days_max,resale_note";

export default async function AdminStoreBrandsPage({ searchParams }: { searchParams: Promise<{ q?: string; notice?: string; error?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "commerce.write")) redirect("/admin/forbidden?needs=commerce.write");
  const { q = "", notice, error } = await searchParams;
  const search = q.replace(/[^a-zA-Z0-9 \-]/g, "").trim().slice(0, 60);
  const [settings, allBrands, syncStatuses, brands] = await Promise.all([
    getCommerceSettings(),
    supabaseRest<Array<{ id: string; slug: string; name: string; resale_enabled: boolean | null }>>("brands?select=id,slug,name,resale_enabled&deleted_at=is.null&is_active=eq.true&order=name.asc&limit=500", { noStore: true }),
    getBrandSyncStatuses(),
    supabaseRest<BrandRow[]>(`brands?select=${COLUMNS}&deleted_at=is.null&order=name.asc&limit=300${search ? `&name=ilike.*${encodeURIComponent(search)}*` : ""}`, { noStore: true }),
  ]);
  const returnTo = `/admin/store/brands${search ? `?q=${encodeURIComponent(search)}` : ""}`;
  const toStop = brandsToStopSelling(allBrands, syncStatuses);
  const offCount = allBrands.filter((brand) => brand.resale_enabled === false).length;

  return (
    <div>
      <PageHeader title="Store" subtitle="How each brand is sold: price, shipping, countries and delivery time." />
      <Tabs label="Store sections" active="/admin/store/brands" tabs={STORE_TABS} />
      {notice ? <Banner tone="success">{notice}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {toStop.length ? (
        <section className={o.card} style={{ marginBottom: 16 }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>{toStop.length} brand{toStop.length === 1 ? "" : "s"} may not be buyable right now</h2>
          <p className={o.muted}>Their last catalog update failed. Closed or password-protected stores are ticked. Stopping a brand hides it from the shop; you can turn it back on below.</p>
          <form action={stopSellingBrandsAction} className={o.forms}>
            <input type="hidden" name="return" value={returnTo} />
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
              {toStop.map((brand) => (
                <li key={brand.id}>
                  <label style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <input type="checkbox" name="brandId" value={brand.id} defaultChecked={brand.reason === "closed"} style={{ width: "auto" }} />
                    <strong>{brand.name}</strong>
                    <Badge tone={brand.reason === "closed" ? "danger" : "warn"}>{brand.reason === "closed" ? "Store closed" : "Update failed"}</Badge>
                  </label>
                </li>
              ))}
            </ul>
            <div className={o.buttons}><SubmitButton pendingText="Saving..." className={styles.button}>Stop selling the ticked brands</SubmitButton></div>
          </form>
        </section>
      ) : null}
      <form className={o.search} action="/admin/store/brands">
        <input name="q" defaultValue={search} placeholder="Find a brand" aria-label="Find a brand" />
        <button className={styles.buttonSecondary} type="submit">Search</button>
      </form>
      <p className={o.muted}>Empty fields use the store rule: {settings.markupPct}% markup, {(settings.defaultShippingCents / 100).toFixed(2)} shipping, shipping worldwide. Turn a brand off to hide it from the shop.{offCount ? ` ${offCount} brand${offCount === 1 ? " is" : "s are"} off right now.` : ""}</p>

      {brands.length === 0 ? <EmptyState title="No brands found">Try another name.</EmptyState> : (
        <div className={o.cards}>
          {brands.map((brand) => (
            <details className={o.card} key={brand.id}>
              <summary style={{ cursor: "pointer", display: "flex", flexWrap: "wrap", gap: "6px 12px", alignItems: "center" }}>
                <strong>{brand.name}</strong>
                {brand.resale_enabled === false ? <Badge tone="danger">Not for sale</Badge> : null}
                {brand.markup_pct !== null ? <Badge tone="info">{Number(brand.markup_pct)}% markup</Badge> : null}
                {brand.ship_flat_rate_cents !== null ? <Badge>Ships {(brand.ship_flat_rate_cents / 100).toFixed(2)}</Badge> : null}
                {brand.ship_countries?.length ? <Badge>{brand.ship_countries.length} countries</Badge> : null}
                <span className={o.muted}>{(brand.product_count ?? 0).toLocaleString()} products</span>
              </summary>
              <form action={saveBrandSellingAction} className={o.forms} style={{ marginTop: 12 }}>
                <input type="hidden" name="brandId" value={brand.id} />
                <input type="hidden" name="brandName" value={brand.name} />
                <input type="hidden" name="return" value={returnTo} />
                <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <input type="checkbox" name="resaleEnabled" defaultChecked={brand.resale_enabled !== false} style={{ width: "auto" }} />
                  <span>Sell this brand on Street</span>
                </label>
                <div className={o.formRow}>
                  <label>Markup (%)<input name="markupPct" inputMode="decimal" defaultValue={brand.markup_pct === null ? "" : String(Number(brand.markup_pct))} placeholder={`${settings.markupPct} (store)`} /></label>
                  <label>Brand shipping ($)<input name="flatRate" inputMode="decimal" defaultValue={brand.ship_flat_rate_cents === null ? "" : (brand.ship_flat_rate_cents / 100).toFixed(2)} placeholder={`${(settings.defaultShippingCents / 100).toFixed(2)} (store)`} /></label>
                </div>
                <div className={o.formRow}>
                  <label>Shipping name<input name="flatName" maxLength={80} defaultValue={brand.ship_flat_rate_name ?? ""} placeholder="Standard shipping" /></label>
                  <label>Ships from<input name="shipFrom" maxLength={2} defaultValue={brand.ship_from_country ?? ""} placeholder="US" /></label>
                </div>
                <label>Only ships to (country codes, empty for worldwide)
                  <input name="countries" defaultValue={(brand.ship_countries ?? []).join(", ")} placeholder="US, CA, GB" />
                </label>
                <div className={o.formRow}>
                  <label>Delivery from (days)<input name="daysMin" inputMode="numeric" defaultValue={brand.ship_days_min ?? ""} /></label>
                  <label>Delivery to (days)<input name="daysMax" inputMode="numeric" defaultValue={brand.ship_days_max ?? ""} /></label>
                </div>
                <label>Note for you (not shown to shoppers)<input name="resaleNote" maxLength={300} defaultValue={brand.resale_note ?? ""} /></label>
                <div className={o.buttons}>
                  <SubmitButton pendingText="Saving…" className={styles.button}>Save {brand.name}</SubmitButton>
                  {brand.store_url ? <a href={brand.store_url} target="_blank" rel="noopener noreferrer" className={styles.buttonSecondary} style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", padding: "0 14px" }}>Open store</a> : null}
                </div>
              </form>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
