export interface PendingPayment {
  orderNo: string;
  amount: number;
  /** Wallet balance just before payment, or NaN when it was not known. */
  balanceBefore: number;
  startedAtMs: number;
}

export interface PendingPaymentStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const PENDING_PAYMENT_BASE_KEY = 'quickmess_pending_payment_v1';

/** Orders are for same-day meals, so an older unresolved payment can no longer be duplicated. */
export const PENDING_PAYMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Remembers a payment from just before it is sent until its result is known, so an app kill
 * or lost connection cannot hide it from the next checkout.
 */
export function createPendingPaymentStore(
  storage: PendingPaymentStorage,
  now: () => number = Date.now,
  baseKey: string = PENDING_PAYMENT_BASE_KEY,
) {
  // The `::regNo` suffix lets removeScopedAccountData() delete the record on sign-out
  const storageKey = (regNo: string) => `${baseKey}::${regNo.trim()}`;

  return {
    async save(regNo: string, payment: PendingPayment): Promise<void> {
      await storage.setItem(storageKey(regNo), JSON.stringify(payment));
    },

    async load(regNo: string): Promise<PendingPayment | null> {
      try {
        const raw = await storage.getItem(storageKey(regNo));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PendingPayment> | null;
        if (!parsed?.orderNo || typeof parsed.startedAtMs !== 'number') return null;
        if (now() - parsed.startedAtMs > PENDING_PAYMENT_MAX_AGE_MS) return null;
        return {
          orderNo: String(parsed.orderNo),
          amount: Number(parsed.amount) || 0,
          // JSON stores NaN as null
          balanceBefore:
            typeof parsed.balanceBefore === 'number' ? parsed.balanceBefore : Number.NaN,
          startedAtMs: parsed.startedAtMs,
        };
      } catch {
        return null;
      }
    },

    async clear(regNo: string): Promise<void> {
      await storage.removeItem(storageKey(regNo));
    },
  };
}
