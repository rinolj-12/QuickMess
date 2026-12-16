/**
 * Tiny generic in-memory cache with write-through and reset support
 * so preferences, favorites, and presets avoid repeated AsyncStorage JSON parses.
 */
export interface CachedValueStore<T> {
  get: () => Promise<T>;
  set: (value: T) => Promise<void>;
  peek: () => T | undefined;
  reset: () => void;
}

export function createCachedValueStore<T>(
  load: () => Promise<T>,
  persist: (value: T) => Promise<void>,
): CachedValueStore<T> {
  let hasValue = false;
  let cached: T;
  let inFlight: Promise<T> | null = null;

  return {
    peek: () => (hasValue ? cached : undefined),
    get: async () => {
      if (hasValue) return cached;
      if (inFlight) return inFlight;
      inFlight = load()
        .then((val) => {
          cached = val;
          hasValue = true;
          return val;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
    set: async (value: T) => {
      cached = value;
      hasValue = true;
      await persist(value);
    },
    reset: () => {
      hasValue = false;
      inFlight = null;
      cached = undefined as unknown as T;
    },
  };
}
