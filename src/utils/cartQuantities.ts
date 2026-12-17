import { useCallback, useSyncExternalStore } from 'react';

/**
 * Per-item cart quantities. A menu card subscribes to its own item only, so tapping ADD re-renders
 * that one card instead of the whole menu list.
 */
type CartLike = Record<string, { quantity?: number } | undefined>;

let quantities = new Map<string, number>();
const listenersByPid = new Map<string, Set<() => void>>();

export function publishCart(cart: CartLike): void {
  const next = new Map<string, number>();
  for (const [pid, line] of Object.entries(cart)) {
    const qty = Number(line?.quantity) || 0;
    if (qty > 0) next.set(pid, qty);
  }
  const prev = quantities;
  quantities = next;
  for (const [pid, listeners] of listenersByPid) {
    if ((prev.get(pid) ?? 0) !== (next.get(pid) ?? 0)) {
      for (const listener of [...listeners]) listener();
    }
  }
}

export function getCartQuantity(pid: string): number {
  return quantities.get(pid) ?? 0;
}

export function subscribeCartQuantity(pid: string, listener: () => void): () => void {
  const listeners = listenersByPid.get(pid) ?? new Set();
  listeners.add(listener);
  listenersByPid.set(pid, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && listenersByPid.get(pid) === listeners) listenersByPid.delete(pid);
  };
}

export function useCartQuantity(pid: string): number {
  const subscribe = useCallback((cb: () => void) => subscribeCartQuantity(pid, cb), [pid]);
  const read = useCallback(() => getCartQuantity(pid), [pid]);
  return useSyncExternalStore(subscribe, read, read);
}
