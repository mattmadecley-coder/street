"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CartItem } from "@/components/cart-context";
import { mergeCart, validCart, type AccountCart } from "@/lib/cart-sync";

const storage = "street-cart-v1";
const endpoint = "/api/account/cart";
function guestCart(): CartItem[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "[]");
    if (Array.isArray(saved)) return saved.filter(item => item && typeof item.productId === "string");
  } catch {}
  return [];
}

export function useSyncedCart() {
  const [items, render] = useState<CartItem[]>([]);
  const [hydrated, ready] = useState(false);
  const current = useRef<CartItem[]>([]);
  const account = useRef<AccountCart | null>(null);
  const flush = useRef<() => void>(() => {});
  const update = useCallback((change: (items: CartItem[]) => CartItem[]) => {
    const next = change(current.current);
    if (next === current.current) return;
    current.current = next;
    render(next);
    if (account.current) flush.current();
    else try { localStorage.setItem(storage, JSON.stringify(next)); } catch {}
  }, []);

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let again = false;
    let refresh = true;
    let generation = 0;
    const display = (lines: CartItem[]) => {
      current.current = lines;
      render(lines);
    };
    display(guestCart());
    async function sync() {
      if (stopped) return;
      if (busy) { again = true; return; }
      busy = true;
      const epoch = generation;
      const stale = () => stopped || epoch !== generation;
      try {
        if (refresh) {
          refresh = false;
          const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(5000) });
          if (stale()) return;
          if (response.status === 401) {
            if (account.current) display(guestCart());
            account.current = null;
            return;
          }
          if (!response.ok) return;
          const remote: AccountCart = await response.json();
          if (stale() || !validCart(remote.items)) return;
          const base = account.current;
          const local = base && base.owner !== remote.owner ? [] : current.current;
          const merged = mergeCart(base?.owner === remote.owner ? base.items : [], local, remote.items);
          account.current = remote;
          if (JSON.stringify(merged) !== JSON.stringify(current.current)) display(merged);
          if (!base) try { localStorage.removeItem(storage); } catch {}
        }
        const base = account.current;
        const lines = current.current;
        if (!base || JSON.stringify(lines) === JSON.stringify(base.items)) return;
        const body = JSON.stringify({ ...base, items: lines });
        const response = await fetch(endpoint, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body, signal: AbortSignal.timeout(8000), keepalive: new Blob([body]).size < 60000,
        });
        if (stale()) return;
        if (response.status === 409 || response.status === 401) {
          refresh = again = true;
        } else if (response.ok) {
          account.current = { ...base, revision: base.revision + 1, items: lines };
          try { localStorage.setItem("street-cart-changed", String(Date.now())); } catch {}
        }
      } catch {
        // Keep edits in memory. Reconcile with the server on reconnect or focus.
        refresh = true;
      } finally {
        busy = false;
        if (!stopped) ready(true);
        if (again) { again = false; void sync(); }
      }
    }
    flush.current = () => { void sync(); };
    const reload = () => { refresh = true; void sync(); };
    const auth = () => {
      generation++;
      if (account.current) display(guestCart());
      account.current = null;
      reload();
    };
    function changed(event: StorageEvent) {
      if (event.key === storage && !account.current && event.newValue !== null) display(guestCart());
      if (event.key === "street-cart-changed") reload();
      if (event.key === "street-account-changed") auth();
    }
    window.addEventListener("storage", changed);
    window.addEventListener("street-account-changed", auth);
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    const timer = window.setInterval(() => {
      if (account.current && !document.hidden) reload();
    }, 60000);
    void sync();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("storage", changed);
      window.removeEventListener("street-account-changed", auth);
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
    };
  }, []);
  return { items, hydrated, update };
}

export function accountChanged() {
  window.dispatchEvent(new Event("street-account-changed"));
  try { localStorage.setItem("street-account-changed", String(Date.now())); } catch {}
}
