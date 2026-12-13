import Link from "next/link";
import { redirect } from "next/navigation";
import styles from "@/app/admin/admin.module.css";
import { Badge, Banner, EmptyState, PageHeader } from "@/components/admin/ui";
import { requireUser } from "@/lib/admin-guard";
import { can } from "@/lib/admin-permissions";
import { listCustomers, safeEmailSearch } from "@/lib/admin-customers";
import { formatCents } from "@/lib/money";
import o from "@/app/admin/orders/orders.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customers" };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

export default async function AdminCustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const principal = await requireUser();
  if (!can(principal.role, "orders.view")) redirect("/admin/forbidden?needs=orders.view");
  const q = safeEmailSearch((await searchParams).q ?? "");
  const { customers, accounts, truncated } = await listCustomers(q).catch(() => ({ customers: null, accounts: 0, truncated: false }));

  return (
    <div>
      <PageHeader title="Customers" subtitle="Everyone who has paid, with guests and accounts together." />
      <form className={o.search} action="/admin/customers">
        <input name="q" defaultValue={q} placeholder="Find an email" aria-label="Find a customer by email" />
        <button className={styles.buttonSecondary} type="submit">Search</button>
      </form>
      {customers === null ? (
        <Banner tone="danger">Could not load customers right now. Reload in a minute.</Banner>
      ) : (
        <>
          <p className={o.muted}>{customers.length.toLocaleString()} {customers.length === 1 ? "customer" : "customers"}{q ? ` matching "${q}"` : ""}. {accounts.toLocaleString()} {accounts === 1 ? "has" : "have"} a Street account.</p>
          {truncated ? <Banner tone="warn">Showing the latest 2,000 paid orders. Search by email to find an older customer.</Banner> : null}
          {customers.length === 0 ? (
            <EmptyState title="No customers yet">People appear here after their first paid order.</EmptyState>
          ) : (
            <table className={styles.table}>
              <thead><tr><th>Email</th><th className={o.num}>Orders</th><th className={o.num}>Paid</th><th>Last order</th><th>Account</th></tr></thead>
              <tbody>
                {customers.map((customer) => (
                  <tr key={customer.email}>
                    <th scope="row"><Link href={`/admin/orders?view=all&q=${encodeURIComponent(customer.email)}`}>{customer.email}</Link> {customer.testOnly ? <Badge tone="warn">Test</Badge> : null}</th>
                    <td className={o.num}>{customer.orders}</td>
                    <td className={o.num}>{formatCents(customer.paidCents)}</td>
                    <td>{day(customer.lastOrderAt)}</td>
                    <td>{customer.hasAccount ? <Badge tone="success">Account</Badge> : <span className={o.muted}>Guest</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
