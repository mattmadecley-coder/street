import type { CartItem } from "@/components/cart-context";

export type AccountCart = { owner: string; revision: number; items: CartItem[] };

// A stale device only contributes the lines it edited since its last successful read.
export function mergeCart(base: CartItem[], local: CartItem[], remote: CartItem[]): CartItem[] {
  const before = new Map(base.map(item => [item.key, item]));
  const merged = new Map(remote.map(item => [item.key, item]));
  for (const item of local) {
    const old = before.get(item.key);
    before.delete(item.key);
    const other = merged.get(item.key);
    if (!old) {
      merged.set(item.key, other ? { ...item, quantity: Math.max(other.quantity, item.quantity), ...(!item.note && other.note !== undefined ? { note: other.note } : {}) } : item);
    } else if (other) {
      const next = { ...other };
      if (item.quantity !== old.quantity) next.quantity = item.quantity;
      if (item.note !== old.note) next.note = item.note;
      if (item.price !== old.price) next.price = item.price;
      merged.set(item.key, next);
    }
  }
  for (const key of before.keys()) merged.delete(key);
  return [...merged.values()];
}

export function validCart(value: unknown): value is CartItem[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  const keys = new Set<string>();
  for (const line of value) {
    if (!line || typeof line !== "object" || keys.has(line.key)) return false;
    keys.add(line.key);
    if (!["productId","slug","title","brandName","brandSlug","image","sourceUrl"].every(k => typeof line[k] === "string")) return false;
    if (!["note","variantLabel","variantId"].every(k => line[k] === undefined || typeof line[k] === "string")) return false;
    if (!line.productId || !line.slug || line.note?.length > 300 ||
        line.key !== line.productId + ":" + (line.variantId ?? "default") ||
        !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 10 ||
        !Number.isFinite(line.price) || line.price < 0) return false;
  }
  return true;
}
