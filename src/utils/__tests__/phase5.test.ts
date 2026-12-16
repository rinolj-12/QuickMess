/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateReorderAvailability,
  findLastOrderForSlot,
} from '../reorder';
import { groupOrdersByDate } from '../orderGrouping';

describe('Smart Slot-Aware Reorder', () => {
  const now = new Date('2026-12-12T12:30:00.000Z'); // 18:00 IST on Sat 12 Dec 2026

  it('finds the most recent successful order for a slot with relative labels', () => {
    const orders = [
      { orderId: '1', sname: 'Snacks', date: '12-Dec-2026', time: '05:10 PM', total: 40, status: 'Success' },
      { orderId: '2', sname: 'Lunch', date: '11-Dec-2026', time: '01:00 PM', total: 120, status: 'Success' },
      { orderId: '3', sname: 'Breakfast', date: '08-Dec-2026', time: '08:15 AM', total: 55, status: 'Success' },
      { orderId: '4', sname: 'Snacks', date: '12-Dec-2026', time: '05:45 PM', total: 99, status: 'Open' }, // ignored
    ];

    const snacks = findLastOrderForSlot(orders, '3', now);
    assert.equal(snacks?.order.orderId, '1');
    assert.equal(snacks?.relativeLabel, 'Earlier Today');

    const lunch = findLastOrderForSlot(orders, '2', now);
    assert.equal(lunch?.order.orderId, '2');
    assert.equal(lunch?.relativeLabel, "Yesterday's Lunch");

    const breakfast = findLastOrderForSlot(orders, '1', now);
    assert.equal(breakfast?.order.orderId, '3');
    assert.equal(breakfast?.relativeLabel, 'Last Breakfast');

    const dinner = findLastOrderForSlot(orders, '4', now);
    assert.equal(dinner, null);
  });

  it('evaluates in-stock, partial, and out-of-stock reorder availability', () => {
    const pastItems = [
      { name: 'Samosa', quantity: 2 },
      { name: 'Tea', quantity: 1 },
    ];

    const allInStock = evaluateReorderAvailability(pastItems, [
      { pid: '1', ides: 'Samosa', stockQty: 5, rt: 20 },
      { pid: '2', ides: 'Tea', stockQty: 10, rt: 15 },
    ]);
    assert.equal(allInStock.status, 'in-stock');
    assert.equal(allInStock.availableItems.length, 2);
    assert.equal(allInStock.missingItems.length, 0);

    const partial = evaluateReorderAvailability(pastItems, [
      { pid: '1', ides: 'Samosa', stockQty: 3, rt: 20 },
      { pid: '2', ides: 'Tea', stockQty: 0, rt: 15 },
    ]);
    assert.equal(partial.status, 'partial');
    assert.equal(partial.availableItems.length, 1);
    assert.equal(partial.missingItems[0].name, 'Tea');

    const noneInStock = evaluateReorderAvailability(pastItems, [
      { pid: '1', ides: 'Samosa', stockQty: 0, rt: 20 },
    ]);
    assert.equal(noneInStock.status, 'out-of-stock');
    assert.equal(noneInStock.availableItems.length, 0);
    assert.equal(noneInStock.missingItems.length, 2);
  });
});

describe('IST Date-Grouped Orders', () => {
  it('groups orders newest-first with Today, Yesterday, and formatted date headers + totals', () => {
    // Saturday 2026-12-12 20:00 IST (14:30 UTC)
    const now = new Date('2026-12-12T14:30:00.000Z');
    const orders = [
      { orderId: 'a', date: '10-Dec-2026', time: '01:00 PM', total: 150, status: 'Success' },
      { orderId: 'b', date: '12-Dec-2026', time: '08:15 AM', total: 45, status: 'Success' },
      { orderId: 'c', date: '12-Dec-2026', time: '05:20 PM', total: 60, status: 'Success' },
      { orderId: 'd', date: '12-Dec-2026', time: '06:00 PM', total: 500, status: 'Open' }, // excluded from spend total
      { orderId: 'e', date: '11-Dec-2026', time: '07:45 PM', total: 90, status: 'Success' },
      { orderId: 'f', date: '05-Nov-2025', time: '12:30 PM', total: 80, status: 'Success' },
    ];

    const sections = groupOrdersByDate(orders, now);
    assert.equal(sections.length, 4);

    assert.equal(sections[0].title, 'Today');
    assert.equal(sections[0].orderCount, 3);
    assert.equal(sections[0].totalSpend, 105);
    assert.deepEqual(
      sections[0].data.map((o) => o.orderId),
      ['d', 'c', 'b'],
    );

    assert.equal(sections[1].title, 'Yesterday');
    assert.equal(sections[1].totalSpend, 90);

    assert.equal(sections[2].title, 'Thu, 10 Dec');
    assert.equal(sections[2].totalSpend, 150);

    assert.equal(sections[3].title, 'Wed, 5 Nov 2025');
    assert.equal(sections[3].totalSpend, 80);

    assert.deepEqual(groupOrdersByDate([], now), []);
  });
});
