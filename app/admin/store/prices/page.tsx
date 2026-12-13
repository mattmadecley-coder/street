import { redirect } from "next/navigation";
import Link from "next/link";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, EmptyState, PageHeader, Tabs } from "@/components/admin/ui";
import { SubmitButton } from "@/components/admin/submit-button";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { marginOf } from "@/lib/admin-commerce";
import { formatCents } from "@/lib/money";
import { supabaseRest } from "@/lib/supabase-rest";
import { savePriceOverrideAction, saveProductShippingAction } from "../actions";
import { STORE_TABS } from "../tabs";
import o from "@/app/admin/orders/orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Store prices" };

type ProductRow = {
  id: string; brands: { slug: string } | null; handle: string | null; title: string; brand_name: string | null; price: number | string | null; street_price: number | string | null;
  street_price_override: number | string | null; primary_image_url: string | null; is_active: boolean | null; is_hidden: boolean | null;
  ship_manual_override: boolean | null; fulfillment_type: string | null; ship_days_min: number | null; ship_days_max: number | null; ship_note: string | null;
};

const COLUMNS = "id,brands(slug),handle,title,brand_name,price,street_price,street_price_override,primary_image_url,is_active,is_hidden,ship_manual_override,fulfillment_type,ship_days_min,ship_days_max,ship_note";
const cents = (value: number | string | null) => Math.round(Number(value ?? 0) * 100);

const VIEWS = [
  { id: "set", label: "Prices you set" },
  { id: "search", label: "Find a product" },
  { id: "thin", label: "Low margin" },
  { id: "review", label: "Needs a look" },
];

// Items whose price is likely a mistake or that cannot sell properly. Each is a quick check, not a block.
const REVIEW_REASONS = [
  { id: "high", label: "Very expensive ($1,500 and up)", filter: "street_price=gte.1500&order=street_price.desc" },
  { id: "noimage", label: "No photo", filter: "primary_image_url=is.null&order=title.asc" },
  { id: "noprice", label: "No brand price", filter: "price=lte.0&order=title.asc" },
];

export default async function AdminStorePricesPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; reason?: string; notice?: string; error?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "commerce.write")) redirect("/admin/forbidden?needs=commerce.write");
  const params = await searchParams;
  const view = VIEWS.some((v) => v.id === params.view) ? params.view! : params.q ? "search" : "set";
  const q = (params.q ?? "").replace(/[^a-zA-Z0-9 \-']/g, "").trim().slice(0, 80);
  const reason = REVIEW_REASONS.find((r) => r.id === params.reason) ?? REVIEW_REASONS[0];

  let rows: ProductRow[] = [];
  if (view === "set") {
    rows = await supabaseRest<ProductRow[]>(`products?select=${COLUMNS}&street_price_override=not.is.null&deleted_at=is.null&order=title.asc&limit=200`, { noStore: true });
  } else if (view === "search" && q) {
    rows = await supabaseRest<ProductRow[]>(`products?select=${COLUMNS}&deleted_at=is.null&or=(title.ilike.*${encodeURIComponent(q)}*,brand_name.ilike.*${encodeURIComponent(q)}*)&order=title.asc&limit=40`, { noStore: true });
  } else if (view === "thin") {
    // Items that were priced by hand below the brand price plus 5%, which is where a mistake would cost money.
    const candidates = await supabaseRest<ProductRow[]>(`products?select=${COLUMNS}&street_price_override=not.is.null&deleted_at=is.null&limit=500`, { noStore: true });
    rows = candidates.filter((p) => cents(p.street_price) < cents(p.price) * 1.05);
  }
  else if (view === "review") {
    rows = await supabaseRest<ProductRow[]>(`products?select=${COLUMNS}&deleted_at=is.null&${reason.filter}&limit=100`, { noStore: true });
  }
  const returnTo = `/admin/store/prices?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ""}${view === "review" ? `&reason=${reason.id}` : ""}`;

  return (
    <div>
      <PageHeader title="Store" subtitle="Set a price for one item. It replaces the markup for every size of that item." />
      <Tabs label="Store sections" active="/admin/store/prices" tabs={STORE_TABS} />
      {params.notice ? <Banner tone="success">{params.notice}</Banner> : null}
      {params.error ? <Banner tone="danger">{params.error}</Banner> : null}

      <nav style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 14px" }} aria-label="Price views">
        {VIEWS.map((v) => <Link key={v.id} href={`/admin/store/prices?view=${v.id}`} className={v.id === view ? styles.button : styles.buttonSecondary} style={{ textDecoration: "none", padding: "6px 14px" }}>{v.label}</Link>)}
      </nav>

      {view === "review" ? (
        <nav style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 14px" }} aria-label="What to look at">
          {REVIEW_REASONS.map((r) => <Link key={r.id} href={`/admin/store/prices?view=review&reason=${r.id}`} className={r.id === reason.id ? styles.button : styles.buttonSecondary} style={{ textDecoration: "none", padding: "6px 14px" }}>{r.label}</Link>)}
        </nav>
      ) : null}

      {view === "search" ? (
        <form className={o.search} action="/admin/store/prices">
          <input type="hidden" name="view" value="search" />
          <input name="q" defaultValue={q} placeholder="Product or brand name" aria-label="Find a product" />
          <button className={styles.buttonSecondary} type="submit">Search</button>
        </form>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title={view === "search" && !q ? "Search for a product" : "Nothing here"}>
          {view === "set" ? "No item has its own price. Every price follows the markup." : view === "thin" ? "No hand-set price is below brand price plus 5%." : view === "review" ? "Nothing to check here." : view === "search" && !q ? "Type part of a product or brand name." : "Nothing matched that search."}
        </EmptyState>
      ) : (
        <div className={o.cards}>
          {rows.map((p) => {
            const margin = marginOf(cents(p.street_price) / 100, cents(p.price) / 100);
            return (
              <article className={o.card} key={p.id}>
                <div className={o.cardHead}>
                  <strong>{p.title}</strong>
                  <span className={o.muted}>{p.brand_name}</span>
                  {p.street_price_override !== null ? <Badge tone="info">Price set by you</Badge> : null}
                  {p.is_hidden || p.is_active === false ? <Badge>Hidden</Badge> : null}
                </div>
                <dl className={o.kv} style={{ maxWidth: 360 }}>
                  <dt>Brand price</dt><dd>{formatCents(cents(p.price))}</dd>
                  <dt>Street price</dt><dd><strong>{formatCents(cents(p.street_price))}</strong></dd>
                  <dt>You keep (before shipping and fees)</dt><dd className={margin.dollars < 0 ? o.bad : undefined}>{formatCents(Math.round(margin.dollars * 100))} ({margin.pct}%)</dd>
                </dl>
                <form action={savePriceOverrideAction} className={o.forms} style={{ maxWidth: 420 }}>
                  <input type="hidden" name="productId" value={p.id} />
                  <input type="hidden" name="productTitle" value={p.title} />
                  <input type="hidden" name="return" value={returnTo} />
                  <label>Set the Street price ($), or empty to use the markup
                    <input name="price" inputMode="decimal" defaultValue={p.street_price_override === null ? "" : Number(p.street_price_override).toFixed(2)} placeholder={Number(p.street_price ?? 0).toFixed(2)} />
                  </label>
                  <div className={o.buttons}>
                    <SubmitButton pendingText="Saving…" className={styles.button}>Save price</SubmitButton>
                    {p.handle && p.brands?.slug ? <Link href={`/products/${p.brands.slug}--${p.handle}`} target="_blank" className={styles.buttonSecondary} style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", padding: "0 14px" }}>View on site</Link> : null}
                  </div>
                </form>
                <form action={saveProductShippingAction} className={o.forms} style={{ maxWidth: 420 }}>
                  <input type="hidden" name="productId" value={p.id} />
                  <input type="hidden" name="productTitle" value={p.title} />
                  <input type="hidden" name="return" value={returnTo} />
                  <label>How this item ships{p.ship_manual_override ? " (set by you)" : ""}
                    <select name="shipMode" defaultValue={p.ship_manual_override && (p.fulfillment_type === "in_stock" || p.fulfillment_type === "preorder" || p.fulfillment_type === "made_to_order") ? p.fulfillment_type : "auto"}>
                      <option value="auto">Automatic (from the brand)</option>
                      <option value="in_stock">Ships right away</option>
                      <option value="preorder">Pre-order</option>
                      <option value="made_to_order">Made to order</option>
                    </select>
                  </label>
                  <label>Business days to ship, from
                    <input name="shipDaysMin" inputMode="numeric" defaultValue={p.ship_manual_override ? p.ship_days_min ?? "" : ""} />
                  </label>
                  <label>to
                    <input name="shipDaysMax" inputMode="numeric" defaultValue={p.ship_manual_override ? p.ship_days_max ?? "" : ""} />
                  </label>
                  <label>Note shown to the buyer (optional)
                    <input name="shipNote" maxLength={200} defaultValue={p.ship_manual_override ? p.ship_note ?? "" : ""} placeholder="Ships late January" />
                  </label>
                  <div className={o.buttons}>
                    <SubmitButton pendingText="Saving…" className={styles.button}>Save shipping</SubmitButton>
                  </div>
                </form>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
