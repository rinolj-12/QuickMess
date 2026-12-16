export interface WalletStoreSnapshot {
  balance: number | null;
  loaded: boolean;
  loading: boolean;
  lastSyncedAt: number;
}

export interface WalletStoreController {
  getSnapshot: () => WalletStoreSnapshot;
  subscribe: (listener: () => void) => () => void;
  refresh: (regNo: string, opts?: { force?: boolean }) => Promise<number | null>;
  setBalance: (balance: number) => void;
  reset: () => void;
}

const DEFAULT_STALE_MS = 30_000;

export function parseBalanceResponse(res: unknown): number | null {
  if (Array.isArray(res) && res.length > 0 && res[0] && typeof res[0] === 'object') {
    const rawBal = (res[0] as { bal?: unknown }).bal;
    if (rawBal !== undefined && rawBal !== null) {
      const parsed = Number.parseFloat(String(rawBal));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Pure offline-first controller for `/api/getstudWBalinfo`.
 * Hydrates instantly from `onCachedData`, deduplicates concurrent fetches,
 * and resets cleanly on logout.
 */
export function createWalletStore(
  fetchBalance: (regNo: string, onCachedData?: (data: unknown) => void) => Promise<unknown>,
  options?: { staleMs?: number; now?: () => number },
): WalletStoreController {
  const staleMs = options?.staleMs ?? DEFAULT_STALE_MS;
  const now = options?.now ?? Date.now;

  let snapshot: WalletStoreSnapshot = {
    balance: null,
    loaded: false,
    loading: false,
    lastSyncedAt: 0,
  };
  let generation = 0;
  let inFlight: Promise<number | null> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const patch = (next: Partial<WalletStoreSnapshot>) => {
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
    setBalance: (balance) => {
      if (!Number.isFinite(balance)) return;
      patch({ balance, loaded: true, lastSyncedAt: now() });
    },
    reset: () => {
      generation += 1;
      inFlight = null;
      snapshot = {
        balance: null,
        loaded: false,
        loading: false,
        lastSyncedAt: 0,
      };
      emit();
    },
    refresh: async (regNo, opts) => {
      const cleanReg = (regNo || '').trim();
      if (!cleanReg) return snapshot.balance;

      const force = Boolean(opts?.force);
      const isFresh =
        snapshot.loaded &&
        snapshot.lastSyncedAt > 0 &&
        now() - snapshot.lastSyncedAt < staleMs;

      if (!force && isFresh) {
        return snapshot.balance;
      }

      if (inFlight && !force) {
        return inFlight;
      }

      const myGen = generation;
      patch({ loading: true });

      const promise = (async () => {
        try {
          const raw = await fetchBalance(cleanReg, (cached) => {
            if (myGen !== generation) return;
            const parsed = parseBalanceResponse(cached);
            if (parsed !== null && snapshot.balance === null) {
              patch({ balance: parsed, loaded: true });
            }
          });
          if (myGen !== generation) return snapshot.balance;
          const parsed = parseBalanceResponse(raw);
          if (parsed !== null) {
            patch({
              balance: parsed,
              loaded: true,
              loading: false,
              lastSyncedAt: now(),
            });
          } else {
            patch({ loading: false });
          }
          return snapshot.balance;
        } catch {
          if (myGen === generation) {
            patch({ loading: false });
          }
          return snapshot.balance;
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
