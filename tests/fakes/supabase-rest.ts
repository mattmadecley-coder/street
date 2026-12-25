// In-memory stand-in for lib/supabase-rest.ts, used only by tests (see tests/alias-hooks.mjs).
// It understands the small slice of PostgREST the admin code uses: eq/neq/gt/gte/lt/lte/is/not.is/in/like/ilike
// filters, order, limit, on_conflict upserts, return=minimal, and a "table does not exist" error.
import { randomUUID } from "node:crypto";

type Row = Record<string, any>;
const tables = new Map<string, Row[]>();
let identity = 0;
export const LIVE_MAX_ROWS = 1000;

export const CATALOG_CACHE_TAG = "street-catalog";
export const CATALOG_REVALIDATE_SECONDS = 3600;
export const ANALYTICS_CACHE_TAG = "street-analytics";
export const ANALYTICS_REVALIDATE_SECONDS = 300;

const failures = new Map<string, Error>();
/** Test helper: make every call to a table throw this error (pass null to stop). */
export function __fail(name: string, error: Error | null) {
  if (error) failures.set(name, error);
  else failures.delete(name);
}

export function __reset() {
  failures.clear();
  tables.clear();
  rpcs.clear();
  identity = 0;
}
/** Registers a table (so it "exists") and optionally seeds rows. */
export function __table(name: string, rows: Row[] = []) {
  tables.set(name, rows.map((row) => ({ ...row })));
}
export function __rows(name: string): Row[] {
  return (tables.get(name) ?? []).map((row) => ({ ...row }));
}
/** Test helper: register a stored procedure (called as rpc/<name>). */
const rpcs = new Map<string, (body: any) => unknown>();
export function __rpc(name: string, handler: (body: any) => unknown) { rpcs.set(name, handler); }
/** Test helper: change rows in place (the rows __rows returns are copies). */
export function __update(name: string, match: (row: Row) => boolean, patch: Row) {
  for (const row of tables.get(name) ?? []) if (match(row)) Object.assign(row, patch);
}
export function __push(name: string, row: Row) {
  (tables.get(name) ?? missing(name)).push({ ...row });
}
export function __drop(name: string) {
  tables.delete(name);
}

export function hasSupabaseCatalog() {
  return true;
}

function missing(name: string): never {
  throw new Error(`Could not find the table 'public.${name}' in the schema cache`);
}

const DEFAULTS: Record<string, () => Row> = {
  brands: () => ({ id: randomUUID() }),
  products: () => ({ id: randomUUID(), is_hidden: false }),
  catalog_sync_runs: () => ({ id: randomUUID(), started_at: new Date().toISOString() }),
  admin_users: () => ({ id: randomUUID(), must_change_password: false, name: "", totp_secret: null, totp_enabled: false, totp_last_step: null, is_active: true, last_login_at: null, created_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  admin_sessions: () => ({ id: randomUUID(), created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), revoked_at: null, ip: null, user_agent: null }),
  audit_log: () => ({ id: ++identity, at: new Date().toISOString(), target_type: null, target_id: null, summary: "", details: {} }),
  admin_state: () => ({ updated_at: new Date().toISOString() }),
  admin_login_attempts: () => ({ fail_count: 0, locked_until: null, updated_at: new Date().toISOString() }),
  email_contacts: () => ({ id: randomUUID(), token: randomUUID(), phone: null, tags: [], emails_sent: 0, open_count: 0, click_count: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  email_contact_events: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
  admin_api_tokens: () => ({ id: randomUUID(), created_at: new Date().toISOString(), last_used_at: null, revoked_at: null }),
  email_campaigns: () => ({ id: randomUUID(), status: "draft", subject: "", preheader: "", template_id: null, segment_id: null, content: null, segment_definition: null, scheduled_at: null, started_at: null, completed_at: null, canceled_at: null, recipients_total: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  email_campaign_sends: () => ({ id: randomUUID(), status: "queued", attempts: 0, resend_id: null, error: null, sent_at: null, delivered_at: null, first_opened_at: null, open_count: 0, first_clicked_at: null, click_count: 0, bounced_at: null, complained_at: null, last_event: null, last_event_at: null, created_at: new Date().toISOString() }),
  email_segments: () => ({ id: randomUUID(), description: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  email_templates: () => ({ id: randomUUID(), subject: "", preheader: "", design: {}, blocks: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(), archived_at: null }),
};
// Orders, shopper accounts and their sign-in codes (the dropship checkout).
Object.assign(DEFAULTS, {
  orders: () => ({ id: randomUUID(), status: "pending", fulfillment_status: "awaiting_payment", paid_at: null, cancelled_at: null, customer_id: null, stripe_payment_intent_id: null, stripe_livemode: false, is_test: true, created_at: new Date().toISOString() }),
  order_items: () => ({ id: randomUUID() }),
  brand_orders: () => ({ id: randomUUID(), status: "awaiting_payment" }),
  order_events: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
  order_refunds: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
  order_requests: () => ({ id: randomUUID(), status: "open", created_at: new Date().toISOString() }),
  stripe_events: () => ({ processed_at: new Date().toISOString() }),
  customers: () => ({ id: randomUUID(), name: null, last_sign_in_at: null, created_at: new Date().toISOString() }),
  customer_login_codes: () => ({ id: randomUUID(), attempts: 0, used_at: null, created_at: new Date().toISOString() }),
  customer_sessions: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
});
const UNIQUE: Record<string, string[]> = { admin_users: ["email"], admin_state: ["key"], admin_login_attempts: ["ip"], email_segments: ["name"], email_contacts: ["email"], admin_api_tokens: ["token_hash"] };

function parse(path: string) {
  const [table, query = ""] = path.split("?");
  const params = query ? query.split("&").map((part) => { const i = part.indexOf("="); return [decodeURIComponent(part.slice(0, i)), decodeURIComponent(part.slice(i + 1))] as const; }) : [];
  return { table, params };
}

function matchesFilter(value: any, spec: string): boolean {
  const dot = spec.indexOf(".");
  const op = spec.slice(0, dot);
  const operand = spec.slice(dot + 1);
  switch (op) {
    case "eq": return String(value) === operand;
    case "neq": return String(value) !== operand;
    case "is": return operand === "null" ? value === null || value === undefined : String(value) === operand;
    case "not": return !matchesFilter(value, operand);
    case "gt": return typeof value === "number" ? value > Number(operand) : String(value) > operand;
    case "gte": return typeof value === "number" ? value >= Number(operand) : String(value) >= operand;
    case "lt": return typeof value === "number" ? value < Number(operand) : String(value) < operand;
    case "lte": return typeof value === "number" ? value <= Number(operand) : String(value) <= operand;
    case "in": return operand.replace(/^\(|\)$/g, "").split(",").map((item) => item.replace(/^"|"$/g, "")).includes(String(value));
    case "like":
    case "ilike": {
      const pattern = new RegExp(`^${operand.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, op === "ilike" ? "i" : "");
      return pattern.test(String(value ?? ""));
    }
    default: throw new Error(`fake REST: unsupported operator ${op}`);
  }
}

function select(rows: Row[], params: ReadonlyArray<readonly [string, string]>) {
  // PostgREST inner embedding removes child rows whose parent is missing or filtered.
  const projection = params.find(([key]) => key === "select")?.[1] ?? "";
  let out: Row[] = projection.includes("orders!inner(")
    ? rows.flatMap((row) => { const order = tables.get("orders")?.find((parent) => parent.id === row.order_id); return order ? [{ ...row, orders: order }] : []; })
    : rows;
  for (const [key, spec] of params) {
    if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
    if (key === "or") {
      const parts = spec.replace(/^\(|\)$/g, "").split(",");
      out = out.filter((row) => parts.some((part) => { const dot = part.indexOf("."); return matchesFilter(row[part.slice(0, dot)], part.slice(dot + 1)); }));
      continue;
    }
    out = out.filter((row) => matchesFilter(key.startsWith("orders.") ? row.orders?.[key.slice(7)] : row[key], spec));
  }
  const order = params.find(([key]) => key === "order")?.[1];
  if (order) {
    const keys = order.split(",").map((item) => { const [column, direction = "asc"] = item.split("."); return { column, desc: direction === "desc" }; });
    out = [...out].sort((a, b) => {
      for (const { column, desc } of keys) {
        const x = a[column]; const y = b[column];
        if (x === y) continue;
        return ((x ?? "") > (y ?? "") ? 1 : -1) * (desc ? -1 : 1);
      }
      return 0;
    });
  }
  const limit = params.find(([key]) => key === "limit")?.[1];
  return limit ? out.slice(0, Number(limit)) : out;
}

function checkUnique(table: string, rows: Row[], candidate: Row, ignore?: Row) {
  for (const column of UNIQUE[table] ?? []) {
    if (rows.some((row) => row !== ignore && row[column] === candidate[column])) throw new Error(`duplicate key value violates unique constraint "${table}_${column}_key"`);
  }
}

export async function supabaseRest<T>(path: string, options: { method?: string; body?: any; prefer?: string; noStore?: boolean } = {}): Promise<T> {
  const { table, params } = parse(path);
  const injected = failures.get(table);
  if (injected) throw injected;
  if (table.startsWith("rpc/")) {
    const handler = rpcs.get(table.slice(4));
    if (!handler) throw new Error(`Could not find the function public.${table.slice(4)} in the schema cache`);
    return handler(options.body) as T;
  }
  const rows = tables.get(table) ?? missing(table);
  const method = options.method ?? "GET";
  const minimal = (options.prefer ?? "").includes("return=minimal");

  // The live API silently caps an unpaged read at 1,000 rows (max-rows); mirror that so tests catch code that forgot to page.
  if (method === "GET") return select(rows, params).slice(0, LIVE_MAX_ROWS).map((row) => ({ ...row })) as T;

  if (method === "POST") {
    const conflict = params.find(([key]) => key === "on_conflict")?.[1];
    const merge = (options.prefer ?? "").includes("resolution=merge-duplicates");
    const ignoreDup = (options.prefer ?? "").includes("resolution=ignore-duplicates");
    const inputs: Row[] = Array.isArray(options.body) ? options.body : [options.body];
    const saved: Row[] = [];
    for (const input of inputs) {
      const keys = conflict ? conflict.split(",") : [];
      const existing = keys.length && merge ? rows.find((row) => keys.every((key) => row[key] === input[key])) : undefined;
      if (existing) { Object.assign(existing, input); saved.push(existing); continue; }
      if (keys.length && ignoreDup && rows.some((row) => keys.every((key) => row[key] === input[key]))) continue;
      const row = { ...(DEFAULTS[table]?.() ?? {}), ...input };
      checkUnique(table, rows, row);
      rows.push(row);
      saved.push(row);
    }
    return (minimal ? null : saved.map((row) => ({ ...row }))) as T;
  }

  if (method === "PATCH") {
    const targets = select(rows, params);
    for (const row of targets) {
      const next = { ...row, ...options.body };
      checkUnique(table, rows, next, row);
      Object.assign(row, options.body);
    }
    return (minimal ? null : targets.map((row) => ({ ...row }))) as T;
  }

  if (method === "DELETE") {
    const targets = new Set(select(rows, params));
    tables.set(table, rows.filter((row) => !targets.has(row)));
    return null as T;
  }
  throw new Error(`fake REST: unsupported method ${method}`);
}

export async function supabaseRestPage<T>(path: string, range: { from: number; to: number }): Promise<{ data: T[]; total: number }> {
  const { table, params } = parse(path);
  const all = select(tables.get(table) ?? missing(table), params.filter(([key]) => key !== "limit"));
  return { data: all.slice(range.from, range.to + 1).map((row) => ({ ...row })) as T[], total: all.length };
}

export async function supabaseRestAll<T>(path: string, pageSize = 500, maxItems?: number): Promise<T> {
  const all: any[] = [];
  for (let from = 0; ; from += pageSize) {
    const page = await supabaseRestPage<any>(path, { from, to: from + pageSize - 1 });
    all.push(...page.data);
    if (page.data.length < pageSize || (maxItems && all.length >= maxItems)) break;
  }
  return (maxItems ? all.slice(0, maxItems) : all) as unknown as T;
}
