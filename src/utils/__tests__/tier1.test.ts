/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatWidgetSnapshot,
  INITIAL_WIDGET_SNAPSHOT,
  mergeWidgetSnapshot,
} from '../widgetSyncCore';
import { createOrderItemsCache } from '../orderItemsCacheCore';

describe('Merged widget snapshot (widgetSyncCore)', () => {
  it('preserves Home balance/allowance when slot status updates and vice versa', () => {
    // 1. Home publishes balance, allowance, and privacy=false
    let snap = mergeWidgetSnapshot(INITIAL_WIDGET_SNAPSHOT, {
      walletBalance: '₹1250.00',
      dailyAllowance: '125.00',
      privacyMode: false,
    });
    let formatted = formatWidgetSnapshot(snap);
    assert.equal(formatted.dailyAllowanceText, '₹125 / day');
    assert.equal(formatted.walletBalanceText, 'Bal: ₹1,250');
    assert.equal(formatted.slotStatusText, 'Ready');

    // 2. Slot status updates without passing balance/allowance
    snap = mergeWidgetSnapshot(snap, {
      slotStatusText: 'Lunch Open',
      activeSessionId: '2',
    });
    formatted = formatWidgetSnapshot(snap);
    assert.equal(formatted.dailyAllowanceText, '₹125 / day');
    assert.equal(formatted.walletBalanceText, 'Bal: ₹1,250');
    assert.equal(formatted.slotStatusText, 'Lunch Open');

    // 3. Home updates privacyMode=true without passing slot fields
    snap = mergeWidgetSnapshot(snap, { privacyMode: true });
    formatted = formatWidgetSnapshot(snap);
    assert.equal(formatted.dailyAllowanceText, '₹••• / day');
    assert.equal(formatted.walletBalanceText, 'Bal: ₹••••');
    assert.equal(formatted.slotStatusText, 'Lunch Open');
  });
});

describe('Immutable order items offline cache (orderItemsCacheCore)', () => {
  it('serves cached items from memory and storage with zero redundant network calls', async () => {
    const store = new Map<string, string>();
    let fetchCalls = 0;

    const cache = createOrderItemsCache(
      {
        async getItem(k) {
          return store.get(k) ?? null;
        },
        async setItem(k, v) {
          store.set(k, v);
        },
      },
      async (orderId) => {
        fetchCalls += 1;
        return [{ itmdes: `Order ${orderId} Item`, pqty: 2, itot: 80 }];
      },
    );

    // 1. Cold miss -> fetches once and writes to persistent storage
    const first = await cache.get('ORD-101');
    assert.equal(fetchCalls, 1);
    assert.deepEqual(first, [{ itmdes: 'Order ORD-101 Item', pqty: 2, itot: 80 }]);
    assert.equal(cache.size(), 1);

    // 2. Second call -> hits in-memory cache (still 1 fetch)
    const second = await cache.get('ORD-101');
    assert.equal(fetchCalls, 1);
    assert.deepEqual(second, first);

    // 3. Simulated cold restart (clear in-memory cache) -> hydrates from storage (still 1 fetch!)
    cache.clearMemory();
    assert.equal(cache.size(), 0);
    const third = await cache.get('ORD-101');
    assert.equal(fetchCalls, 1);
    assert.deepEqual(third, first);
    assert.equal(cache.size(), 1);
  });

  it('does not permanently cache empty or non-array responses', async () => {
    const store = new Map<string, string>();
    let fetchCalls = 0;

    const cache = createOrderItemsCache(
      {
        async getItem(k) {
          return store.get(k) ?? null;
        },
        async setItem(k, v) {
          store.set(k, v);
        },
      },
      async () => {
        fetchCalls += 1;
        return fetchCalls === 1 ? [] : [{ itmdes: 'Masala Dosa', pqty: 1, itot: 40 }];
      },
    );

    const first = await cache.get('ORD-EMPTY');
    assert.deepEqual(first, []);
    assert.equal(fetchCalls, 1);
    assert.equal(cache.size(), 0);

    const second = await cache.get('ORD-EMPTY');
    assert.equal(fetchCalls, 2);
    assert.deepEqual(second, [{ itmdes: 'Masala Dosa', pqty: 1, itot: 40 }]);
  });
});
