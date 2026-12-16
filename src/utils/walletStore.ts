import { useSyncExternalStore } from 'react';
import { api, registerSessionResetListener } from './api';
import {
  createWalletStore,
  parseBalanceResponse,
  type WalletStoreController,
  type WalletStoreSnapshot,
} from './walletStoreCore';
import { demoStore, isDemoMode } from '../stores/demoStore';

export { parseBalanceResponse, type WalletStoreSnapshot };

const realWalletStore = createWalletStore(
  (regNo, onCachedData) => api.getBalance(regNo, onCachedData),
  { staleMs: 30_000 },
);

registerSessionResetListener(() => {
  realWalletStore.reset();
});

export const walletStore: WalletStoreController = {
  getSnapshot: () => (isDemoMode() ? demoStore.getWalletSnapshot() : realWalletStore.getSnapshot()),
  subscribe: (listener) => {
    const unsubReal = realWalletStore.subscribe(listener);
    const unsubDemo = demoStore.subscribe(listener);
    return () => {
      unsubReal();
      unsubDemo();
    };
  },
  refresh: async (regNo, opts) => {
    if (isDemoMode()) {
      return demoStore.getBalance();
    }
    return realWalletStore.refresh(regNo, opts);
  },
  setBalance: (balance) => {
    if (isDemoMode()) {
      demoStore.setBalance(balance);
      return;
    }
    realWalletStore.setBalance(balance);
  },
  reset: () => {
    realWalletStore.reset();
  },
};

export function useWalletStore(): WalletStoreSnapshot {
  return useSyncExternalStore(
    walletStore.subscribe,
    walletStore.getSnapshot,
    walletStore.getSnapshot,
  );
}

export function resetWalletStore(): void {
  realWalletStore.reset();
}
