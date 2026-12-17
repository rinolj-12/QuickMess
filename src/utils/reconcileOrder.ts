import { isSuccessOrderStatus, mapOrders, type MappedOrderRecord } from './orderUtils';

export const RECONCILE_INITIAL_DELAY_MS = 2_500;
export const RECONCILE_RETRY_DELAY_MS = 4_000;

export interface ReconcileOrderParams {
  orderNo: string;
  expectedAmount: number;
  balanceBefore: number;
  fetchOrderHistory: () => Promise<unknown>;
  fetchBalance: () => Promise<number>;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  initialDelayMs?: number;
  retryDelayMs?: number;
}

export type ReconcileOrderResult =
  | { outcome: 'CONFIRMED'; order: MappedOrderRecord }
  | { outcome: 'FAILED_SAFE_RETRY'; reason: string }
  | { outcome: 'FAILED_BALANCE_CHANGED'; reason: string }
  | { outcome: 'NEEDS_CHECK'; reason: string };

const FAILED_STATUSES = new Set(['open', 'failed']);
const CANCEL_STATUSES = new Set(['cancelled', 'canceled', 'y']);

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(new Error('Aborted'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function normalizeOrderId(val: unknown): string {
  return String(val ?? '').trim().replace(/^#/, '').toLowerCase();
}

function findMatchingOrder(rawHistory: unknown, orderNo: string): MappedOrderRecord | undefined {
  const target = normalizeOrderId(orderNo);
  if (!target) return undefined;

  const targetNum = /^\d+$/.test(target) ? Number.parseInt(target, 10) : Number.NaN;
  const hasPositiveTargetNum = Number.isSafeInteger(targetNum) && targetNum > 0;

  const orders = mapOrders(rawHistory);
  return orders.find((ord) => {
    const candidate = normalizeOrderId(ord.orderId);
    if (!candidate) return false;
    if (candidate === target) return true;
    if (hasPositiveTargetNum && /^\d+$/.test(candidate)) {
      const candidateNum = Number.parseInt(candidate, 10);
      return Number.isSafeInteger(candidateNum) && candidateNum === targetNum;
    }
    return false;
  });
}

function isFailedOrCancelledOrder(order: MappedOrderRecord): boolean {
  const status = order.status.trim().toLowerCase();
  const cancelStatus = order.cancelStatus.trim().toLowerCase();
  return FAILED_STATUSES.has(status) || CANCEL_STATUSES.has(cancelStatus);
}

async function fetchSnapshot(
  fetchOrderHistory: () => Promise<unknown>,
  fetchBalance: () => Promise<number>,
): Promise<{
  history: unknown;
  historyKnown: boolean;
  balanceAfter: number;
  balanceKnown: boolean;
}> {
  const [historyRes, balanceRes] = await Promise.allSettled([
    fetchOrderHistory(),
    fetchBalance(),
  ]);

  const history = historyRes.status === 'fulfilled' ? historyRes.value : undefined;
  const rawBalance = balanceRes.status === 'fulfilled' ? Number(balanceRes.value) : Number.NaN;
  const balanceKnown = Number.isFinite(rawBalance);

  return {
    history,
    historyKnown: Array.isArray(history),
    balanceAfter: balanceKnown ? rawBalance : Number.NaN,
    balanceKnown,
  };
}

function evaluateMatch(
  order: MappedOrderRecord,
  balanceBefore: number,
  balanceAfter: number,
  balanceKnown: boolean,
): ReconcileOrderResult | null {
  if (isSuccessOrderStatus(order.status)) {
    return { outcome: 'CONFIRMED', order };
  }

  if (isFailedOrCancelledOrder(order)) {
    if (!balanceKnown) {
      return {
        outcome: 'NEEDS_CHECK',
        reason: 'Order failed on server, could not verify wallet balance',
      };
    }
    if (balanceAfter >= balanceBefore) {
      return { outcome: 'FAILED_SAFE_RETRY', reason: 'Order failed on server' };
    }
    return {
      outcome: 'FAILED_BALANCE_CHANGED',
      reason: 'Order failed but wallet balance changed — check History for refund',
    };
  }

  return null;
}

/**
 * Reconciles an uncertain Proodle payment attempt against Order History and wallet balance.
 *
 * Financial safety contract:
 * - Only returns FAILED_SAFE_RETRY when the server confirms failure/absence AND balance is unchanged.
 * - Returns NEEDS_CHECK whenever the wallet was debited without a confirmed receipt, or when
 *   Order History or the balance could not be read.
 * - `fetchOrderHistory` and `fetchBalance` must reject when offline, never return cached data.
 */
export async function reconcileUncertainOrder(
  params: ReconcileOrderParams,
): Promise<ReconcileOrderResult> {
  const {
    orderNo,
    expectedAmount,
    balanceBefore,
    fetchOrderHistory,
    fetchBalance,
    sleepFn = defaultSleep,
    signal,
    initialDelayMs = RECONCILE_INITIAL_DELAY_MS,
    retryDelayMs = RECONCILE_RETRY_DELAY_MS,
  } = params;

  const hasValidBaseline = Number.isFinite(balanceBefore);
  const safeExpected = Number.isFinite(expectedAmount) ? Math.max(0, expectedAmount) : 0;

  await sleepFn(initialDelayMs, signal);

  // First check
  const first = await fetchSnapshot(fetchOrderHistory, fetchBalance);
  const firstMatch = findMatchingOrder(first.history, orderNo);
  if (firstMatch) {
    const evaluated = evaluateMatch(
      firstMatch,
      balanceBefore,
      first.balanceAfter,
      first.balanceKnown && hasValidBaseline,
    );
    if (evaluated) return evaluated;
  }

  if (
    first.balanceKnown &&
    hasValidBaseline &&
    safeExpected > 0 &&
    first.balanceAfter <= balanceBefore - safeExpected
  ) {
    return { outcome: 'NEEDS_CHECK', reason: 'Wallet debited, receipt pending' };
  }

  // Wait and re-check once
  await sleepFn(retryDelayMs, signal);

  const second = await fetchSnapshot(fetchOrderHistory, fetchBalance);
  const secondMatch = findMatchingOrder(second.history, orderNo);
  if (secondMatch) {
    const evaluated = evaluateMatch(
      secondMatch,
      balanceBefore,
      second.balanceAfter,
      second.balanceKnown && hasValidBaseline,
    );
    if (evaluated) return evaluated;
    return { outcome: 'NEEDS_CHECK', reason: 'Order status is still pending on server' };
  }

  if (!second.historyKnown || !second.balanceKnown || !hasValidBaseline) {
    return {
      outcome: 'NEEDS_CHECK',
      reason: 'Could not verify order status or wallet balance',
    };
  }

  if (safeExpected > 0 && second.balanceAfter <= balanceBefore - safeExpected) {
    return { outcome: 'NEEDS_CHECK', reason: 'Wallet debited, receipt pending' };
  }

  if (second.balanceAfter < balanceBefore) {
    return {
      outcome: 'FAILED_BALANCE_CHANGED',
      reason: 'Order not found but wallet balance changed — check History for refund',
    };
  }

  return { outcome: 'FAILED_SAFE_RETRY', reason: 'Order was not placed' };
}
