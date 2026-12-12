"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type CartItem = {
  key: string;
  productId: string;
  slug: string;
  title: string;
  brandName: string;
  brandSlug: string;
  price: number;
  image: string;
  sourceUrl: string;
  variantId?: string;
  variantLabel?: string;
  quantity: number;
  /** The shopper's note for this item ("medium please"), sent with the order. */
  note?: string;
};

/** Most of one item a shopper can order; the checkout enforces the same number. */
export const MAX_CART_QUANTITY = 10;

type CartContextValue = {
  items: CartItem[];
  count: number;
  subtotal: number;
  /** False until the saved cart has been read from the browser, so pages do not flash "empty". */
  ready: boolean;
  addItem: (item: Omit<CartItem, "key" | "quantity">, quantity?: number) => void;
  removeItem: (key: string) => void;
  setQuantity: (key: string, quantity: number) => void;
  setNote: (key: string, note: string) => void;
  /** Takes the store's current price for a line (used after a price change was shown to the shopper). */
  setPrice: (key: string, price: number) => void;
  clear: () => void;
};

const STORAGE_KEY = "street-cart-v1";
const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as CartItem[];
        if (Array.isArray(parsed)) setItems(parsed.filter((item) => item && typeof item.productId === "string").map((item) => ({ ...item, quantity: Math.min(MAX_CART_QUANTITY, Math.max(1, Number(item.quantity) || 1)) })));
      }
    } catch {}
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {}
  }, [items, hydrated]);

  // Another tab changed the cart: follow it.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEY || event.newValue == null) return;
      try {
        const parsed = JSON.parse(event.newValue) as CartItem[];
        if (Array.isArray(parsed)) setItems(parsed);
      } catch {}
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo<CartContextValue>(() => ({
    items,
    ready: hydrated,
    count: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    addItem(item, quantity = 1) {
      const key = `${item.productId}:${item.variantId ?? "default"}`;
      setItems((current) => {
        const existing = current.find((entry) => entry.key === key);
        if (existing) return current.map((entry) => entry.key === key ? { ...entry, price: item.price, note: item.note ?? entry.note, quantity: Math.min(MAX_CART_QUANTITY, entry.quantity + quantity) } : entry);
        return [...current, { ...item, key, quantity: Math.min(MAX_CART_QUANTITY, quantity) }];
      });
    },
    removeItem(key) { setItems((current) => current.filter((item) => item.key !== key)); },
    setQuantity(key, quantity) {
      if (quantity <= 0) return setItems((current) => current.filter((item) => item.key !== key));
      setItems((current) => current.map((item) => item.key === key ? { ...item, quantity: Math.min(MAX_CART_QUANTITY, quantity) } : item));
    },
    setNote(key, note) { setItems((current) => current.map((item) => item.key === key ? { ...item, note: note.slice(0, 300) } : item)); },
    setPrice(key, price) { setItems((current) => (current.some((item) => item.key === key && item.price !== price) ? current.map((item) => item.key === key ? { ...item, price } : item) : current)); },
    // Keep the same array when already empty, so clearing twice never triggers another render.
    clear() { setItems((current) => (current.length ? [] : current)); },
  }), [items, hydrated]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used inside CartProvider");
  return context;
}
