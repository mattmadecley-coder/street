"use client";

import { useSyncedCart } from "@/components/use-synced-cart";
import { createContext, useContext, useMemo, type ReactNode } from "react";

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

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { items, hydrated, update: setItems } = useSyncedCart();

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
  }), [items, hydrated, setItems]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used inside CartProvider");
  return context;
}
