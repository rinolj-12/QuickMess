import { mapOrders, type MappedOrderRecord } from './orderUtils';

export interface OrdersStoreSnapshot {
  orders: MappedOrderRecord[];
  loaded: boolean;
  loading: boolean;
  lastSyncedAt: number;
}

export interface OrdersStoreController {
  getSnapshot: () => OrdersStoreSnapshot;
  subscribe: (listener: () => void) => () => void;
  refresh: (internalId: string, opts?: { force?: boolean }) => Promise<MappedOrderRecord[]>;
  seedOrders: (orders: MappedOrderRecord[]) => void;
  reset: () => void;
}

const DEFAULT_STALE_MS = 45_000;

/**
 * Pure offline-first controller for `/api/GetOrderList`.
 * - Renders cached orders instantly via `onCachedData`
 * - Deduplicates concurrent in-flight requests
 * - Applies a stale-while-revalidate window unless `force: true`
 * - Resets cleanly on account logout
 */
export function createOrdersStore(
  fetchOrders: (internalId: string, onCachedData?: (data: unknown) => void) => Promise<unknown>,
  options?: { staleMs?: number; now?: () => number },
): OrdersStoreController {
  const staleMs = options?.staleMs ?? DEFAULT_STALE_MS;
  const now = options?.now ?? Date.now;

  let snapshot: OrdersStoreSnapshot = {
    orders: [],
    loaded: false,
    loading: false,
    lastSyncedAt: 0,
  };
  let generation = 0;
  let inFlight: Promise<MappedOrderRecord[]> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const patch = (next: Partial<OrdersStoreSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    seedOrders: (orders) => {
      patch({ orders, loaded: true, lastSyncedAt: now() });
    },
    reset: () => {
      generation += 1;
      inFlight = null;
      snapshot = {
        orders: [],
        loaded: false,
        loading: false,
        lastSyncedAt: 0,
      };
      emit();
    },
    refresh: async (internalId, opts) => {
      const cleanId = (internalId || '').trim();
      if (!cleanId) return snapshot.orders;

      const force = Boolean(opts?.force);
      const isFresh =
        snapshot.loaded &&
        snapshot.lastSyncedAt > 0 &&
        now() - snapshot.lastSyncedAt < staleMs;

      if (!force && isFresh) {
        return snapshot.orders;
      }

      if (inFlight && !force) {
        return inFlight;
      }

      const myGen = generation;
      patch({ loading: true });

      const promise = (async () => {
        try {
          const raw = await fetchOrders(cleanId, (cached) => {
            if (myGen !== generation) return;
            const parsed = mapOrders(cached);
            if (parsed.length > 0 && !snapshot.loaded) {
              patch({ orders: parsed, loaded: true });
            }
          });
          if (myGen !== generation) return snapshot.orders;
          const parsed = mapOrders(raw);
          if (parsed.length > 0 || !snapshot.loaded) {
            patch({
              orders: parsed,
              loaded: true,
              loading: false,
              lastSyncedAt: now(),
            });
          } else {
            patch({ loading: false, lastSyncedAt: now() });
          }
          return snapshot.orders;
        } catch {
          if (myGen === generation) {
            patch({ loading: false });
          }
          return snapshot.orders;
        } finally {
          if (myGen === generation) {
            inFlight = null;
          }
        }
      })();

      inFlight = promise;
      return promise;
    },
  };
}
