/// <reference types="node" />
import assert from 'node:assert/strict';
import Module from 'node:module';
import { beforeEach, describe, it } from 'node:test';
import { createPendingPaymentStore, PENDING_PAYMENT_MAX_AGE_MS } from '../pendingPaymentCore';
import { reconcileUncertainOrder } from '../reconcileOrder';

const storage = new Map<string, string>();
const asyncStorage = {
  getItem: async (k: string) => storage.get(k) ?? null,
  setItem: async (k: string, v: string) => {
    storage.set(k, v);
  },
  removeItem: async (k: string) => {
    storage.delete(k);
  },
};

const mod = Module as unknown as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const originalLoad = mod._load;
mod._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') return { Platform: { OS: 'android' } };
  if (request === '@react-native-async-storage/async-storage') {
    return { __esModule: true, default: asyncStorage };
  }
  if (request === 'expo-secure-store') {
    return {
      getItemAsync: async () => null,
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { api } = require('../api') as typeof import('../api');

const noSleep = async () => {};

function respondWith(history: string, balance: string): typeof fetch {
  return (async (input: unknown) => {
    const body = String(input).includes('getstudWBalinfo') ? balance : history;
    return new Response(body, { status: 200 });
  }) as typeof fetch;
}

const offline = (async () => {
  throw new Error('Network request failed');
}) as typeof fetch;

describe('Order checks after an uncertain payment', () => {
  beforeEach(() => {
    storage.clear();
  });

  it('never calls a paid order safe to retry while offline, even with cached history and balance', async () => {
    globalThis.fetch = respondWith('[]', '[{"bal":"500"}]');
    await api.getOrderHistory('I1');
    await api.getBalance('R1');
    await new Promise((resolve) => setTimeout(resolve, 5));

    globalThis.fetch = offline;
    const result = await reconcileUncertainOrder({
      orderNo: '777',
      expectedAmount: 80,
      balanceBefore: 500,
      fetchOrderHistory: () => api.getOrderHistory('I1', undefined, { networkOnly: true }),
      fetchBalance: async () => {
        const res = await api.getBalance('R1', undefined, { networkOnly: true });
        return Number(res[0].bal);
      },
      sleepFn: noSleep,
    });

    assert.equal(result.outcome, 'NEEDS_CHECK');
  });

  it('still serves cached history to ordinary screens while offline', async () => {
    globalThis.fetch = respondWith('[{"OrderNo":"1"}]', '[]');
    await api.getOrderHistory('I1');
    await new Promise((resolve) => setTimeout(resolve, 5));

    globalThis.fetch = offline;
    assert.deepEqual(await api.getOrderHistory('I1'), [{ OrderNo: '1' }]);
  });

  it('needs a check when the balance loads but Order History does not', async () => {
    const result = await reconcileUncertainOrder({
      orderNo: '777',
      expectedAmount: 80,
      balanceBefore: 500,
      fetchOrderHistory: async () => {
        throw new Error('Network request failed');
      },
      fetchBalance: async () => 500,
      sleepFn: noSleep,
    });

    assert.equal(result.outcome, 'NEEDS_CHECK');
  });

  it('allows a retry when fresh history lacks the order and the balance is unchanged', async () => {
    const result = await reconcileUncertainOrder({
      orderNo: '777',
      expectedAmount: 80,
      balanceBefore: 500,
      fetchOrderHistory: async () => [],
      fetchBalance: async () => 500,
      sleepFn: noSleep,
    });

    assert.equal(result.outcome, 'FAILED_SAFE_RETRY');
  });
});

describe('Pending payment store', () => {
  const pending = { orderNo: '777', amount: 80, balanceBefore: 500, startedAtMs: 1_000 };

  beforeEach(() => {
    storage.clear();
  });

  it('returns a saved payment after the app restarts', async () => {
    await createPendingPaymentStore(asyncStorage, () => 2_000).save('R1', pending);
    const afterRestart = createPendingPaymentStore(asyncStorage, () => 2_000);
    assert.deepEqual(await afterRestart.load('R1'), pending);
  });

  it('keeps an unknown starting balance unknown', async () => {
    const store = createPendingPaymentStore(asyncStorage, () => 2_000);
    await store.save('R1', { ...pending, balanceBefore: Number.NaN });
    assert.ok(Number.isNaN((await store.load('R1'))?.balanceBefore));
  });

  it('keeps accounts separate', async () => {
    const store = createPendingPaymentStore(asyncStorage, () => 2_000);
    await store.save('R1', pending);
    assert.equal(await store.load('R2'), null);
  });

  it('forgets a cleared payment', async () => {
    const store = createPendingPaymentStore(asyncStorage, () => 2_000);
    await store.save('R1', pending);
    await store.clear('R1');
    assert.equal(await store.load('R1'), null);
  });

  it('ignores a payment older than the limit', async () => {
    const store = createPendingPaymentStore(
      asyncStorage,
      () => pending.startedAtMs + PENDING_PAYMENT_MAX_AGE_MS + 1,
    );
    await store.save('R1', pending);
    assert.equal(await store.load('R1'), null);
  });

  it('ignores corrupt stored data', async () => {
    const store = createPendingPaymentStore(asyncStorage, () => 2_000);
    await store.save('R1', pending);
    for (const key of storage.keys()) storage.set(key, '{broken');
    assert.equal(await store.load('R1'), null);
  });
});
