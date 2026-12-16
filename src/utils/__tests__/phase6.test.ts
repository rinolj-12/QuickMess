/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyDietary, extractMenuCategories, filterMenuItems, sortFavoritesFirst } from '../menuFilter';
import { getSlotCountdownStatus, makeISTDate } from '../schedule';
import { buildBackupPayload, validateBackupPayload } from '../backupCore';

describe('Menu Filter & Favorites', () => {
  const sampleItems = [
    { pid: '1', name: 'Masala Dosa', rt: 55, stockQty: 10 },
    { pid: '2', name: 'Plain Idli', rt: 30, stockQty: 0 },
    { pid: '3', name: 'Filter Coffee', rt: 20, stockQty: 5 },
    { pid: '4', name: 'Chicken Biryani', rt: 120, stockQty: 4 },
  ];

  it('filters by query, favorites, in-stock, price cap, and combined criteria', () => {
    const favs = new Set(['plain idli', 'filter coffee']);

    assert.equal(filterMenuItems(sampleItems, { query: 'dosa' }).length, 1);
    assert.equal(filterMenuItems(sampleItems, { favoritesOnly: true, favoriteNames: favs }).length, 2);
    assert.equal(filterMenuItems(sampleItems, { inStockOnly: true }).length, 3);
    assert.equal(filterMenuItems(sampleItems, { maxPrice: 40 }).length, 2);
    assert.equal(filterMenuItems(sampleItems, { maxPrice: 60 }).length, 3);

    const combined = filterMenuItems(sampleItems, {
      favoritesOnly: true,
      inStockOnly: true,
      maxPrice: 40,
      favoriteNames: favs,
    });
    assert.deepEqual(
      combined.map((i) => i.pid),
      ['3'],
    );

    const sorted = sortFavoritesFirst(sampleItems, favs);
    assert.deepEqual(
      sorted.slice(0, 2).map((i) => i.pid),
      ['2', '3'],
    );
  });

  it('classifies Veg and Non-Veg accurately (treating eggless as veg)', () => {
    const items = [
      { pid: '1', name: 'Chicken Biryani', rt: 120, stockQty: 4 },
      { pid: '2', name: 'Eggless Cake', rt: 40, stockQty: 5 },
      { pid: '3', name: 'Bread Omelette', rt: 50, stockQty: 3 },
      { pid: '4', name: 'Paneer Butter Masala', rt: 90, stockQty: 2 },
    ];
    assert.equal(classifyDietary(items[0]), 'non-veg');
    assert.equal(classifyDietary(items[1]), 'veg');
    assert.equal(classifyDietary(items[2]), 'non-veg');
    assert.equal(classifyDietary(items[3]), 'veg');

    assert.deepEqual(
      filterMenuItems(items, { dietary: 'veg' }).map((i) => i.pid),
      ['2', '4'],
    );
    assert.deepEqual(
      filterMenuItems(items, { dietary: 'non-veg' }).map((i) => i.pid),
      ['1', '3'],
    );
  });

  it('matches item names only (ranked exact -> prefix -> substring) and filters categories', () => {
    const snacks = [
      { pid: '1', name: 'Iced Tea', stall: 'Fruiteria', rt: 25, stockQty: 4 },
      { pid: '2', name: 'Cold Coffee', stall: 'Fruiteria', ldes: 'steamed milk blend', rt: 40, stockQty: 4 },
      { pid: '3', name: 'Tea', stall: 'Hot Drinks', rt: 15, stockQty: 10 },
      { pid: '4', name: 'Tea Cake', stall: 'Bakes & Breads', rt: 30, stockQty: 5 },
    ];
    assert.deepEqual(
      filterMenuItems(snacks, { query: 'tea' }).map((i) => i.pid),
      ['3', '4', '1'],
    );
    assert.deepEqual(extractMenuCategories(snacks), ['Fruiteria', 'Hot Drinks', 'Bakes & Breads']);
    assert.deepEqual(
      filterMenuItems(snacks, { category: 'Fruiteria' }).map((i) => i.pid),
      ['1', '2'],
    );
  });

  it('includes quickmess_favorites_v1 safely in backups', () => {
    const json = buildBackupPayload({
      quickmess_favorites_v1: JSON.stringify(['Samosa', 'Tea']),
      sessionData: JSON.stringify({ pin: '9999' }),
    });
    assert.equal(json.includes('sessionData'), false);
    const validated = validateBackupPayload(json);
    assert.equal(validated.ok, true);
    if (!validated.ok) return;
    assert.equal(validated.entries.quickmess_favorites_v1, JSON.stringify(['samosa', 'tea']));
  });
});

describe('Live Slot Countdown Status', () => {
  it('computes upcoming, open, urgent closing soon, weekend 20m trim, and closed states', () => {
    // Tuesday Breakfast: open 06:45, deadline 09:00
    const tueEarly = makeISTDate(2026, 10, 24, 6, 31);
    const up = getSlotCountdownStatus('1', tueEarly);
    assert.equal(up.state, 'upcoming');
    assert.equal(up.label, 'Opens in 14m');
    assert.equal(up.urgent, false);

    const tueOpen = makeISTDate(2026, 10, 24, 8, 32);
    const op = getSlotCountdownStatus('1', tueOpen);
    assert.equal(op.state, 'open');
    assert.equal(op.label, 'Closes in 28m');
    assert.equal(op.urgent, false);

    // Weekend Saturday Breakfast: open 07:15, trimmed deadline 09:10
    const satUrgent = makeISTDate(2026, 11, 12, 8, 55);
    const ur = getSlotCountdownStatus('1', satUrgent);
    assert.equal(ur.state, 'open');
    assert.equal(ur.label, 'Closes in 15m');
    assert.equal(ur.urgent, true);

    const satClosed = makeISTDate(2026, 11, 12, 9, 10);
    const cl = getSlotCountdownStatus('1', satClosed);
    assert.equal(cl.state, 'closed');
    assert.equal(cl.label, 'Closed for today');
  });
});
