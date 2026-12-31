'use client';

import { useSyncExternalStore } from 'react';

export type CartEntry = {
  variantId: number;
  quantity: number;
  name: string;
  slug: string;
  option: string;
  photo?: string;
  price: string;
};

const cartKey = 'actv.store.cart.v1';
const signal = 'actv:store:cart';
export const maxQuantity = 10;
const noEntries: CartEntry[] = [];
let cachedValue: string | null | undefined;
let cachedCart: CartEntry[] = noEntries;

function isEntry(entry: unknown): entry is CartEntry {
  if (!entry || typeof entry !== 'object') return false;
  const item = entry as Partial<CartEntry>;
  return Number.isSafeInteger(item.variantId) && Number(item.variantId) > 0 &&
    Number.isSafeInteger(item.quantity) && Number(item.quantity) > 0 && Number(item.quantity) <= maxQuantity &&
    typeof item.name === 'string' && typeof item.slug === 'string' && typeof item.option === 'string' &&
    typeof item.price === 'string' && (item.photo === undefined || typeof item.photo === 'string');
}

function readCart() {
  try {
    const raw = localStorage.getItem(cartKey);
    if (raw === cachedValue) return cachedCart;
    cachedValue = raw;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cachedCart = Array.isArray(parsed) ? parsed.filter(isEntry) : noEntries;
  } catch {
    cachedCart = noEntries;
  }
  return cachedCart;
}

function writeCart(next: CartEntry[]) {
  try {
    localStorage.setItem(cartKey, JSON.stringify(next));
    window.dispatchEvent(new Event(signal));
    return true;
  } catch {
    return false;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(signal, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(signal, listener);
    window.removeEventListener('storage', listener);
  };
}

export const useCart = () => useSyncExternalStore(subscribe, readCart, () => noEntries);

export function addToCart(entry: CartEntry) {
  const current = readCart();
  const previous = current.find(({ variantId }) => variantId === entry.variantId);
  if ((previous?.quantity ?? 0) + entry.quantity > maxQuantity) return 'limit';
  const next = previous
    ? current.map((item) => item.variantId === entry.variantId ? { ...entry, quantity: previous.quantity + entry.quantity } : item)
    : [...current, entry];
  return writeCart(next) ? 'added' : 'failed';
}

export function changeCartQuantity(variantId: number, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > maxQuantity) return false;
  return writeCart(readCart().flatMap((item) => item.variantId !== variantId ? [item] : quantity ? [{ ...item, quantity }] : []));
}

export function checkoutItems(cart: CartEntry[]) {
  return cart.map(({ variantId, quantity }) => ({ variantId, quantity })).sort((a, b) => a.variantId - b.variantId);
}

export function clearPurchasedCart(id: string, items: ReturnType<typeof checkoutItems>) {
  try {
    const saved = sessionStorage.getItem('actv.store.checkout');
    if (!saved) return;
    const previous = JSON.parse(saved) as { id: string; items: ReturnType<typeof checkoutItems> };
    const purchased = JSON.stringify([...items].sort((a, b) => a.variantId - b.variantId).map(({ variantId, quantity }) => ({ variantId, quantity })));
    if (id === previous.id && purchased === JSON.stringify(previous.items) &&
      purchased === JSON.stringify(checkoutItems(readCart())) && writeCart([])) sessionStorage.removeItem('actv.store.checkout');
  } catch {
    // A paid order still appears even if the device blocks browser storage.
  }
}

export function finishCheckoutAttempt(id: string) {
  try {
    const checkout = JSON.parse(sessionStorage.getItem('actv.store.checkout') ?? 'null');
    const attempt = JSON.parse(sessionStorage.getItem('actv.store.attempt') ?? 'null');
    if (checkout?.id === id && JSON.stringify(checkout.items) === attempt?.cartVersion) {
      sessionStorage.removeItem('actv.store.attempt');
    }
  } catch {
    // The server cookie, not browser storage, authorizes payment confirmation.
  }
}
