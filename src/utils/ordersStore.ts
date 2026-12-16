import { useSyncExternalStore } from 'react';
import { api, registerSessionResetListener } from './api';
import {
  createOrdersStore,
  type OrdersStoreController,
  type OrdersStoreSnapshot,
} from './ordersStoreCore';
import { demoStore, isDemoMode } from '../stores/demoStore';

export type { OrdersStoreSnapshot };

const realOrdersStore = createOrdersStore(
  (internalId, onCachedData) => api.getOrderHistory(internalId, onCachedData),
  { staleMs: 45_000 },
);

registerSessionResetListener(() => {
  realOrdersStore.reset();
});

export const ordersStore: OrdersStoreController = {
  getSnapshot: () => (isDemoMode() ? demoStore.getOrdersSnapshot() : realOrdersStore.getSnapshot()),
  subscribe: (listener) => {
    const unsubReal = realOrdersStore.subscribe(listener);
    const unsubDemo = demoStore.subscribe(listener);
    return () => {
      unsubReal();
      unsubDemo();
    };
  },
  refresh: async (internalId, opts) => {
    if (isDemoMode()) {
      return demoStore.getOrdersSnapshot().orders;
    }
    return realOrdersStore.refresh(internalId, opts);
  },
  seedOrders: (orders) => {
    if (isDemoMode()) return;
    realOrdersStore.seedOrders(orders);
  },
  reset: () => {
    realOrdersStore.reset();
  },
};

export function useOrdersStore(): OrdersStoreSnapshot {
  return useSyncExternalStore(
    ordersStore.subscribe,
    ordersStore.getSnapshot,
    ordersStore.getSnapshot,
  );
}

export function resetOrdersStore(): void {
  realOrdersStore.reset();
}
