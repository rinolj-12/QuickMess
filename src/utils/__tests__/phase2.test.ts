/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSpendInsights, inferMealSlot, parseOrderDate } from '../insights';
import {
  ALLOWED_BACKUP_KEYS,
  BACKUP_SCHEMA_VERSION,
  buildBackupPayload,
  validateBackupPayload,
} from '../backupCore';

describe('Spend Insights (Local Math)', () => {
  it('handles empty order history gracefully', () => {
    const res = computeSpendInsights({
      orders: [],
      now: new Date(2026, 11, 12),
      dailyAllowance: 150,
    });
    assert.equal(res.weekTotal, 0);
    assert.equal(res.monthTotal, 0);
    assert.equal(res.avgDailySpend, 0);
    assert.equal(res.paceStatus, 'ON_TRACK');
    assert.equal(res.topItems.length, 0);
    assert.equal(res.bySlot.length, 4);
    assert.equal(res.totalSuccessOrders, 0);
  });

  it('computes weekly/monthly totals, pace badge, top 5 items, and slot breakdown', () => {
    // Saturday 2026-12-12 -> Monday of this week is 2026-12-07
    const now = new Date(2026, 11, 12, 20, 0);
    const orders = [
      {
        orderId: '1',
        date: '12-Dec-2026',
        time: '08:15 AM',
        total: 100,
        status: 'Success',
        items: [
          { name: 'Idli', quantity: 2, total: 60 },
          { name: 'Tea', quantity: 2, total: 40 },
        ],
      },
      {
        orderId: '2',
        date: '10/12/2026',
        time: '01:05 PM',
        total: 200,
        status: 'Success',
        items: [
          { name: 'Biryani', quantity: 1, total: 150 },
          { name: 'Tea', quantity: 1, total: 20 },
          { name: 'Paneer Roll', quantity: 1, total: 30 },
        ],
      },
      {
        orderId: '3',
        date: '2026-12-02',
        time: '05:30 PM',
        total: 300,
        status: 'Success',
        items: [
          { name: 'Samosa', quantity: 5, total: 100 },
          { name: 'Puff', quantity: 3, total: 90 },
          { name: 'Dosa', quantity: 2, total: 110 },
        ],
      },
      {
        orderId: '4',
        date: '12-Dec-2026',
        time: '08:30 PM',
        total: 999,
        status: 'Open', // failed order must be excluded
      },
    ];

    const res = computeSpendInsights({ orders, now, dailyAllowance: 40 });
    assert.equal(res.totalSuccessOrders, 3);
    assert.equal(res.weekTotal, 300); // orders 1 & 2
    assert.equal(res.weekOrderCount, 2);
    assert.equal(res.monthTotal, 600); // orders 1, 2 & 3
    assert.equal(res.monthOrderCount, 3);
    assert.equal(res.avgDailySpend, 50); // 600 / 12
    assert.equal(res.paceStatus, 'OVER_PACE');

    assert.equal(res.topItems.length, 5);
    assert.equal(res.topItems[0].name, 'Samosa');
    assert.equal(res.topItems[0].quantity, 5);
    assert.equal(res.topItems[1].name, 'Puff');
    assert.equal(res.topItems[1].quantity, 3);
    assert.equal(res.topItems[2].name, 'Tea');
    assert.equal(res.topItems[2].quantity, 3);

    assert.equal(res.bySlot.find((s) => s.sessionId === '1')?.spend, 100);
    assert.equal(res.bySlot.find((s) => s.sessionId === '2')?.spend, 200);
    assert.equal(res.bySlot.find((s) => s.sessionId === '3')?.spend, 300);
    assert.equal(res.bySlot.find((s) => s.sessionId === '4')?.spend, 0);

    // Date & slot helpers sanity
    assert.equal(parseOrderDate('12-Dec-2026')?.getDate(), 12);
    assert.equal(inferMealSlot({ sname: 'Dinner Session' }), '4');
  });
});

describe('Backup & Restore (Zero Credentials)', () => {
  it('excludes sessionData and PINs on export and accepts valid restore payloads', () => {
    const json = buildBackupPayload(
      {
        user_nickname_v1: 'Rinol',
        quickmess_allowance_end_v1: JSON.stringify({ monthKey: '2026-12', endDay: 22 }),
        sessionData: JSON.stringify({ regNo: 'SECRET', pin: '1234' }),
      },
      '2026-12-12T15:00:00.000Z',
    );

    assert.equal(json.includes('sessionData'), false);
    assert.equal(json.includes('SECRET'), false);
    assert.equal(json.includes('1234'), false);

    const validated = validateBackupPayload(json);
    assert.equal(validated.ok, true);
    if (!validated.ok) return;
    assert.equal(validated.restoredKeys.length, 2);
    assert.ok(ALLOWED_BACKUP_KEYS.includes('quickmess_favorites_v1'));
  });

  it('rejects malformed JSON, wrong schemaVersion, and credential/unknown keys', () => {
    assert.equal(validateBackupPayload('').ok, false);
    assert.equal(validateBackupPayload('{not-json').ok, false);
    assert.equal(
      validateBackupPayload(JSON.stringify({ schemaVersion: 99, data: {} })).ok,
      false,
    );

    const injectedCreds = JSON.stringify({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00.000Z',
      data: {
        user_nickname_v1: 'Rinol',
        sessionData: '{"pin":"1234"}',
      },
    });
    const res = validateBackupPayload(injectedCreds);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /disallowed|unknown/i);
    }

    const badPreset = JSON.stringify({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00.000Z',
      data: {
        quickmess_presets_v1: JSON.stringify([{ invalid: true }]),
      },
    });
    assert.equal(validateBackupPayload(badPreset).ok, false);
  });
});
