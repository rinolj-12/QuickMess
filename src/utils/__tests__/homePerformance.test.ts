/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCartQuantity, publishCart, subscribeCartQuantity } from '../cartQuantities';
import { FERRIS_REST, ferrisCardStyle } from '../ferrisMotion';
import {
  fitCartToStock,
  forEachLimited,
  formatBalance,
  mapMenuResponse,
  reuseUnchangedItems,
} from '../menuItems';

describe('Scroll effect', () => {
  const at = (cardTop: number) => ferrisCardStyle(cardTop, 96, 1000, 700, 100, 600);

  it('reuses one object for resting and off-screen cards so they send no updates', () => {
    assert.equal(at(1300), FERRIS_REST);
    assert.equal(at(1310), FERRIS_REST);
    assert.equal(at(5000), FERRIS_REST);
    assert.equal(at(0), FERRIS_REST);
  });

  it('shrinks, fades and drifts cards at the edge', () => {
    const top = at(1052);
    assert.equal(top.opacity, 0.72);
    assert.deepEqual(top.transform, [{ scale: 0.9 }, { translateY: -5 }]);
    assert.equal(at(1600).transform[1].translateY, 5);
  });
});

describe('Cart quantities', () => {
  it('notifies only the items whose quantity changed', () => {
    const calls: string[] = [];
    publishCart({});
    const offA = subscribeCartQuantity('a', () => calls.push('a'));
    const offB = subscribeCartQuantity('b', () => calls.push('b'));
    publishCart({ a: { quantity: 1 } });
    publishCart({ a: { quantity: 1 }, b: { quantity: 2 } });
    publishCart({ b: { quantity: 2 } });
    offA();
    offB();
    publishCart({});
    assert.deepEqual(calls, ['a', 'b', 'a']);
    assert.equal(getCartQuantity('b'), 0);
  });
});

describe('Menu items', () => {
  const raw = (pid: number, stock: number) => ({ meitid: pid, meitdes: `Item ${pid}`, retrt: 40, StockQty: stock });
  const map = (...rows: object[]) => mapMenuResponse(rows, { withImages: true });

  it('keeps the same list when a stock refresh changes nothing', () => {
    const prev = map(raw(1, 5), raw(2, 5));
    assert.equal(reuseUnchangedItems(prev, map(raw(1, 5), raw(2, 5))), prev);
  });

  it('replaces only the item whose stock moved', () => {
    const prev = map(raw(1, 5), raw(2, 5));
    const next = reuseUnchangedItems(prev, map(raw(1, 5), raw(2, 4)));
    assert.equal(next[0], prev[0]);
    assert.equal(next[1].stockQty, 4);
  });

  it('notices a new order of the same items', () => {
    const prev = map(raw(1, 5), raw(2, 5));
    assert.deepEqual(
      reuseUnchangedItems(prev, map(raw(2, 5), raw(1, 5))).map((i) => i.pid),
      ['2', '1'],
    );
  });

  it('keeps the cart on refresh, trimming only what is no longer in stock', () => {
    const cart = { '1': { pid: '1', quantity: 3 }, '2': { pid: '2', quantity: 1 }, '9': { pid: '9', quantity: 1 } };
    assert.equal(fitCartToStock(cart, map(raw(1, 5), raw(2, 5))), cart);
    const fitted = fitCartToStock(cart, map(raw(1, 2), raw(2, 0)));
    assert.equal(fitted['1'].quantity, 2);
    assert.equal(fitted['2'], undefined);
    assert.equal(fitted['9'].quantity, 1);
  });

  it('limits parallel requests and survives failures', async () => {
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    await forEachLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      if (n === 4) throw new Error('offline');
      done.push(n);
    });
    assert.equal(peak, 3);
    assert.deepEqual(done.sort(), [1, 2, 3, 5, 6, 7]);
  });

  it('formats whole and decimal balances', () => {
    assert.equal(formatBalance(500), '₹500.00');
    assert.equal(formatBalance(12.5), '₹12.50');
  });
});

it('the first cards stay full size until the list is scrolled', () => {
  const firstCard = (scrollY: number) => ferrisCardStyle(10, 96, scrollY, 700, 10, 684);
  assert.equal(firstCard(0), FERRIS_REST);
  assert.equal(firstCard(-30), FERRIS_REST);
  assert.ok(firstCard(40).transform[0].scale < 1);
  // Easing in, not jumping, as scrolling begins.
  assert.ok(firstCard(2).transform[0].scale > 0.995);
});
