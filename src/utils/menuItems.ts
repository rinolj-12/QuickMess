type MenuItem = Record<string, any>;

/** Normalizes a raw Proodle menu reply into the shape Home's cards use. */
export function mapMenuResponse(res: unknown, opts: { withImages: boolean }): MenuItem[] {
  if (!Array.isArray(res)) return [];
  return res.map((item) => ({
    ...item,
    pid: (item.meitid || item.pid)?.toString(),
    ides: item.meitdes || item.ides || item.dispname,
    rt: item.retrt || item.rt,
    skid: item.skuid,
    tb: item.tb,
    sname: item.odtdes,
    type: item.type,
    dtstr: item.dtstr,
    ldes: item.dispname,
    stockQty: item.StockQty !== undefined ? item.StockQty : 999,
    img: opts.withImages
      ? `https://vit-proodle.expertsoftsys.com/images/${item.meitid || item.pid}.jpg`
      : undefined,
  }));
}

function isSameItem(a: MenuItem, b: MenuItem): boolean {
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((k) => Object.is(a[k], b[k]));
}

/**
 * Keeps the previous object for every item that did not change, and the previous array when none
 * did, so a routine stock refresh only re-renders the cards whose stock or price moved.
 */
export function reuseUnchangedItems(prev: MenuItem[], next: MenuItem[]): MenuItem[] {
  const prevByPid = new Map(prev.map((it) => [it.pid, it]));
  let changed = prev.length !== next.length;
  const merged = next.map((item, i) => {
    const old = prevByPid.get(item.pid);
    const result = old && isSameItem(old, item) ? old : item;
    if (result !== prev[i]) changed = true;
    return result;
  });
  return changed ? merged : prev;
}

/** Same idea for lists whose items are already shared: keeps the old array if it holds the same items. */
export function reuseArray<T>(prev: T[] | undefined, next: T[]): T[] {
  return prev && prev.length === next.length && next.every((it, i) => it === prev[i]) ? prev : next;
}

export type CartLines = Record<string, MenuItem & { quantity: number }>;

/**
 * Brings cart quantities in line with fresh stock. Items the menu does not mention (for example from
 * another meal) are left alone. Returns the same cart object when nothing had to change.
 */
export function fitCartToStock(cart: CartLines, menu: MenuItem[]): CartLines {
  const stockByPid = new Map(menu.map((it) => [String(it.pid), Number(it.stockQty)]));
  let changed = false;
  const next: CartLines = {};
  for (const [pid, line] of Object.entries(cart)) {
    const stock = stockByPid.get(pid);
    if (stock === undefined || !Number.isFinite(stock) || line.quantity <= stock) {
      next[pid] = line;
      continue;
    }
    changed = true;
    if (stock > 0) next[pid] = { ...line, stockQty: stock, quantity: stock };
  }
  return changed ? next : cart;
}

/** Runs `worker` over `items`, at most `limit` at a time. Failures are skipped. */
export async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

export function formatBalance(amount: number): string {
  return `₹${amount.toFixed(2)}`;
}
