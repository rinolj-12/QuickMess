import AsyncStorage from '@react-native-async-storage/async-storage';
import { scopedAccountKey } from './accountScope';
import { registerSessionResetListener } from './api';
import { normalizeItemName } from './menuFilter';
import { createCachedValueStore } from './prefsCache';

export const FAVORITES_STORAGE_KEY = 'quickmess_favorites_v1';

const favoritesCache = createCachedValueStore<string[]>(
  async () => {
    try {
      const raw = await AsyncStorage.getItem(scopedAccountKey(FAVORITES_STORAGE_KEY));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const unique = new Set<string>();
      for (const entry of parsed) {
        if (typeof entry === 'string') {
          const clean = normalizeItemName(entry);
          if (clean) unique.add(clean);
        }
      }
      return Array.from(unique);
    } catch {
      return [];
    }
  },
  async (unique) => {
    try {
      await AsyncStorage.setItem(scopedAccountKey(FAVORITES_STORAGE_KEY), JSON.stringify(unique));
    } catch {
      // Non-fatal
    }
  },
);

export function resetFavoritesCache(): void {
  favoritesCache.reset();
}

registerSessionResetListener(() => {
  favoritesCache.reset();
});

export async function loadFavorites(): Promise<string[]> {
  const cached = await favoritesCache.get();
  return [...cached];
}

export async function saveFavorites(names: readonly string[]): Promise<string[]> {
  const unique = Array.from(
    new Set(names.map((n) => normalizeItemName(n)).filter(Boolean)),
  );
  await favoritesCache.set(unique);
  return [...unique];
}

export async function toggleFavoriteName(
  current: readonly string[],
  rawName: string,
): Promise<string[]> {
  const key = normalizeItemName(rawName);
  if (!key) return [...current];
  const exists = current.some((n) => normalizeItemName(n) === key);
  const next = exists
    ? current.filter((n) => normalizeItemName(n) !== key)
    : [...current, key];
  return saveFavorites(next);
}
