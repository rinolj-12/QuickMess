import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOrdersStore } from '../ordersStoreCore';
import { createWalletStore, parseBalanceResponse } from '../walletStoreCore';
import { createCachedValueStore } from '../prefsCache';
import { isSuccessOrderStatus, mapOrders, parseTimeMinutes } from '../orderUtils';

describe('tier2 shared stores & helpers', () => {
  it('parseTimeMinutes handles 12h, 24h, and invalid values', () => {
    assert.equal(parseTimeMinutes('09:30 AM'), 570);
    assert.equal(parseTimeMinutes('12:00 AM'), 0);
    assert.equal(parseTimeMinutes('12:15 PM'), 735);
    assert.equal(parseTimeMinutes('17:45'), 1065);
    assert.equal(parseTimeMinutes('invalid'), null);
    assert.equal(parseTimeMinutes(undefined), null);
  });

  it('isSuccessOrderStatus and mapOrders normalize Proodle order payloads', () => {
    assert.equal(isSuccessOrderStatus('Success'), true);
    assert.equal(isSuccessOrderStatus('paid'), true);
    assert.equal(isSuccessOrderStatus('Pending'), false);

    const mapped = mapOrders([
      {
        OrderId: '123',
        sname: 'Lunch',
        OrderDate: '12-Dec-2026',
        OrderTime: '01:15 PM',
        NetAmount: '85',
        Status: 'Success',
      },
      {
        orderId: '456',
        dtstr: '11-Dec-2026',
        total: 40,
        status: 'Failed',
      },
    ]);
    assert.equal(mapped.length, 2);
    assert.equal(mapped[0].orderId, '123');
    assert.equal(mapped[0].sname, 'Lunch');
    assert.equal(mapped[0].total, 85);
    assert.equal(mapped[1].orderId, '456');
    assert.equal(mapped[1].sname, 'Order');
    assert.equal(mapped[1].total, 40);
  });

  it('ordersStore deduplicates concurrent fetches, serves SWR cache, and resets cleanly', async () => {
    let clock = 1000;
    let calls = 0;
    const store = createOrdersStore(
      async (_id, onCachedData) => {
        calls += 1;
        onCachedData?.([
          { OrderId: 'cached-1', OrderDate: '12-Dec-2026', NetAmount: 50, Status: 'Success' },
        ]);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return [
          { OrderId: 'live-1', OrderDate: '12-Dec-2026', NetAmount: 65, Status: 'Success' },
        ];
      },
      { staleMs: 45_000, now: () => clock },
    );

    // Concurrent calls share 1 in-flight request
    const [r1, r2] = await Promise.all([store.refresh('u1'), store.refresh('u1')]);
    assert.equal(calls, 1);
    assert.equal(r1[0].orderId, 'live-1');
    assert.equal(r2[0].orderId, 'live-1');
    assert.equal(store.getSnapshot().loaded, true);

    // Fresh SWR hit triggers 0 network calls
    clock += 10_000;
    const cachedHit = await store.refresh('u1');
    assert.equal(calls, 1);
    assert.equal(cachedHit[0].orderId, 'live-1');

    // Force refresh bypasses SWR window
    await store.refresh('u1', { force: true });
    assert.equal(calls, 2);

    // Reset clears cached state so next call fetches again
    store.reset();
    assert.equal(store.getSnapshot().loaded, false);
    assert.equal(store.getSnapshot().orders.length, 0);
    await store.refresh('u1');
    assert.equal(calls, 3);
  });

  it('walletStore hydrates from cache, deduplicates fetches, and resets', async () => {
    assert.equal(parseBalanceResponse([{ bal: '420.5' }]), 420.5);
    assert.equal(parseBalanceResponse([]), null);

    let calls = 0;
    let sawCached = false;
    const wallet = createWalletStore(
      async (_regNo, onCachedData) => {
        calls += 1;
        onCachedData?.([{ bal: '100' }]);
        sawCached = wallet.getSnapshot().balance === 100;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return [{ bal: '250.25' }];
      },
      { staleMs: 30_000 },
    );

    const [b1, b2] = await Promise.all([wallet.refresh('24BCE1234'), wallet.refresh('24BCE1234')]);
    assert.equal(calls, 1);
    assert.equal(sawCached, true);
    assert.equal(b1, 250.25);
    assert.equal(b2, 250.25);

    wallet.reset();
    assert.equal(wallet.getSnapshot().balance, null);
    assert.equal(wallet.getSnapshot().loaded, false);
  });

  it('createCachedValueStore caches reads, writes through, and resets', async () => {
    let storageVal = 'alpha';
    let reads = 0;
    let writes = 0;

    const store = createCachedValueStore<string>(
      async () => {
        reads += 1;
        return storageVal;
      },
      async (v) => {
        writes += 1;
        storageVal = v;
      },
    );

    assert.equal(await store.get(), 'alpha');
    assert.equal(await store.get(), 'alpha');
    assert.equal(reads, 1);

    await store.set('beta');
    assert.equal(writes, 1);
    assert.equal(await store.get(), 'beta');
    assert.equal(reads, 1);

    store.reset();
    storageVal = 'gamma';
    assert.equal(await store.get(), 'gamma');
    assert.equal(reads, 2);
  });
});
