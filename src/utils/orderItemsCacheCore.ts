export interface OrderItemsStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

const ORDER_ITEMS_CACHE_PREFIX = 'cache_order_items_';

/**
 * Creates a permanent cache-first loader for immutable completed order line items.
 * Order: in-memory Map (0ms) -> persistent storage (0ms network) -> network fetcher.
 */
export function createOrderItemsCache(
  storage: OrderItemsStorageAdapter,
  fetcher: (orderId: string) => Promise<unknown>,
) {
  const memory = new Map<string, unknown[]>();

  return {
    async get(orderId: string): Promise<unknown> {
      const key = String(orderId ?? '').trim();
      if (!key) return [];

      const memHit = memory.get(key);
      if (memHit !== undefined) {
        return memHit;
      }

      const storageKey = `${ORDER_ITEMS_CACHE_PREFIX}${key}`;
      try {
        const raw = await storage.getItem(storageKey);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            memory.set(key, parsed);
            return parsed;
          }
        }
      } catch {
        // Ignore corrupt/unavailable storage and fall back to network
      }

      const res = await fetcher(key);
      if (Array.isArray(res) && res.length > 0) {
        memory.set(key, res);
        void storage.setItem(storageKey, JSON.stringify(res)).catch(() => {});
      }
      return res;
    },

    clearMemory(): void {
      memory.clear();
    },

    size(): number {
      return memory.size;
    },
  };
}
