import AsyncStorage from '@react-native-async-storage/async-storage';
import { scopedAccountKey } from './accountScope';
import { registerSessionResetListener } from './api';
import { createCachedValueStore } from './prefsCache';

export const CUSTOM_FILTERS_STORAGE_KEY = 'quickmess_custom_filters_v1';
export const DISCOVERED_CATEGORIES_STORAGE_KEY = 'quickmess_discovered_categories_v1';

export interface CustomFilterChip {
  id: string;
  label: string;
  keywords: string[];
  categories: string[];
  enabled: boolean;
}

export const DEFAULT_CUSTOM_FILTERS: readonly CustomFilterChip[] = [
  {
    id: 'juices',
    label: 'Juices',
    categories: ['Fruiteria'],
    keywords: [
      'juice',
      'lime',
      'shake',
      'mojito',
      'lassi',
      'cooler',
      'smoothie',
      'buttermilk',
      'cold coffee',
    ],
    enabled: true,
  },
];

function cleanStringList(input: readonly unknown[], lowerCase = false): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lowerCase ? key : trimmed);
  }
  return out;
}

export function validateCustomFilterChip(raw: unknown): CustomFilterChip | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  if (typeof obj.label !== 'string' || !obj.label.trim()) return null;
  if (!Array.isArray(obj.keywords) || !Array.isArray(obj.categories)) return null;
  if (typeof obj.enabled !== 'boolean') return null;

  return {
    id: obj.id.trim(),
    label: obj.label.trim().slice(0, 28),
    keywords: cleanStringList(obj.keywords, true),
    categories: cleanStringList(obj.categories, false),
    enabled: obj.enabled,
  };
}

export function parseCustomFiltersList(rawJson: string | null): CustomFilterChip[] {
  if (!rawJson) return DEFAULT_CUSTOM_FILTERS.map((c) => ({ ...c, keywords: [...c.keywords], categories: [...c.categories] }));
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return DEFAULT_CUSTOM_FILTERS.map((c) => ({ ...c, keywords: [...c.keywords], categories: [...c.categories] }));
    }
    const valid: CustomFilterChip[] = [];
    const seenIds = new Set<string>();
    for (const entry of parsed) {
      const chip = validateCustomFilterChip(entry);
      if (chip && !seenIds.has(chip.id)) {
        seenIds.add(chip.id);
        valid.push(chip);
      }
    }
    return valid;
  } catch {
    return DEFAULT_CUSTOM_FILTERS.map((c) => ({ ...c, keywords: [...c.keywords], categories: [...c.categories] }));
  }
}

const customFiltersCache = createCachedValueStore<CustomFilterChip[]>(
  async () => {
    try {
      const raw = await AsyncStorage.getItem(scopedAccountKey(CUSTOM_FILTERS_STORAGE_KEY));
      if (!raw) {
        return DEFAULT_CUSTOM_FILTERS.map((c) => ({
          ...c,
          keywords: [...c.keywords],
          categories: [...c.categories],
        }));
      }
      return parseCustomFiltersList(raw);
    } catch {
      return DEFAULT_CUSTOM_FILTERS.map((c) => ({
        ...c,
        keywords: [...c.keywords],
        categories: [...c.categories],
      }));
    }
  },
  async (chips) => {
    try {
      await AsyncStorage.setItem(scopedAccountKey(CUSTOM_FILTERS_STORAGE_KEY), JSON.stringify(chips));
    } catch {
      // Non-fatal
    }
  },
);

const discoveredCategoriesCache = createCachedValueStore<string[]>(
  async () => {
    try {
      const raw = await AsyncStorage.getItem(DISCOVERED_CATEGORIES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? cleanStringList(parsed, false) : [];
    } catch {
      return [];
    }
  },
  async (cats) => {
    try {
      await AsyncStorage.setItem(DISCOVERED_CATEGORIES_STORAGE_KEY, JSON.stringify(cats));
    } catch {
      // Non-fatal
    }
  },
);

export function resetCustomFiltersCache(): void {
  customFiltersCache.reset();
}

registerSessionResetListener(() => {
  resetCustomFiltersCache();
});

export async function loadCustomFilters(): Promise<CustomFilterChip[]> {
  const cached = await customFiltersCache.get();
  return cached.map((c) => ({ ...c, keywords: [...c.keywords], categories: [...c.categories] }));
}

export async function saveCustomFilters(chips: readonly CustomFilterChip[]): Promise<CustomFilterChip[]> {
  const sanitized = chips
    .map((c) => validateCustomFilterChip(c))
    .filter((c): c is CustomFilterChip => c !== null);
  await customFiltersCache.set(sanitized);
  return sanitized.map((c) => ({ ...c, keywords: [...c.keywords], categories: [...c.categories] }));
}

export async function toggleCustomFilterEnabled(
  current: readonly CustomFilterChip[],
  chipId: string,
): Promise<CustomFilterChip[]> {
  const next = current.map((c) => (c.id === chipId ? { ...c, enabled: !c.enabled } : c));
  return saveCustomFilters(next);
}

export async function addCustomFilterChip(
  current: readonly CustomFilterChip[],
  input: { label: string; keywords: string[]; categories: string[] },
): Promise<CustomFilterChip[]> {
  const label = input.label.trim().slice(0, 28);
  const slugBase = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'filter';
  const existingIds = new Set(current.map((c) => c.id));
  let id = slugBase;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${slugBase}-${suffix}`;
    suffix += 1;
  }

  const nextChip: CustomFilterChip = {
    id,
    label,
    keywords: cleanStringList(input.keywords, true),
    categories: cleanStringList(input.categories, false),
    enabled: true,
  };
  return saveCustomFilters([...current, nextChip]);
}

export async function deleteCustomFilterChip(
  current: readonly CustomFilterChip[],
  chipId: string,
): Promise<CustomFilterChip[]> {
  const next = current.filter((c) => c.id !== chipId);
  return saveCustomFilters(next);
}

export async function loadDiscoveredCategories(): Promise<string[]> {
  const cached = await discoveredCategoriesCache.get();
  return [...cached];
}

export async function mergeDiscoveredCategories(newCats: readonly string[]): Promise<string[]> {
  if (newCats.length === 0) return loadDiscoveredCategories();
  const existing = await discoveredCategoriesCache.get();
  const merged = cleanStringList([...existing, ...newCats], false);
  if (merged.length !== existing.length) {
    await discoveredCategoriesCache.set(merged);
  }
  return merged;
}
