import type { CustomFilterChip } from './customFilters';

export type PriceCapOption = null | 40 | 60 | 100;
export type DietaryFilter = 'all' | 'veg' | 'non-veg';

export interface FilterableMenuItem {
  name?: string;
  ides?: string;
  stall?: string;
  skudes?: string;
  ldes?: string;
  price?: number;
  rt?: number;
  stockQty?: number;
}

export interface MenuFilterCriteria {
  query?: string;
  category?: string | null;
  customFilter?: CustomFilterChip | null;
  favoritesOnly?: boolean;
  inStockOnly?: boolean;
  maxPrice?: PriceCapOption;
  dietary?: DietaryFilter;
  favoriteNames?: ReadonlySet<string> | readonly string[];
}

const EGGLESS_PATTERN = /\begg\s*-?\s*less\b/i;
const NON_VEG_PATTERN =
  /\b(chicken|chiken|egg|eggs|mutton|fish|prawn|prawns|shrimp|beef|pork|crab|meat|omelette|omlette|keema|kebab|kabab|non[\s-]?veg|sausage|nugget|ham|bacon)\b/i;

/**
 * Classifies a menu item as 'veg' or 'non-veg' using name/description keywords.
 * Treats explicit "eggless" items as 'veg'.
 */
export function classifyDietary(item: FilterableMenuItem): 'veg' | 'non-veg' {
  const combined = `${getMenuItemName(item)} ${String(item.ldes ?? '')}`.trim();
  if (!combined) return 'veg';
  if (EGGLESS_PATTERN.test(combined)) return 'veg';
  if (NON_VEG_PATTERN.test(combined)) return 'non-veg';
  return 'veg';
}

export function normalizeItemName(raw: string | undefined | null): string {
  return (raw || '').trim().toLowerCase();
}

export function getMenuItemName(item: FilterableMenuItem): string {
  return String(item.ides ?? item.name ?? '').trim();
}

export function getMenuItemCategory(item: FilterableMenuItem): string {
  return String(item.skudes ?? item.stall ?? '').trim();
}

/**
 * Extracts unique non-empty categories from a meal slot's menu items.
 * Preserves first-seen display casing (deduplicated case-insensitively).
 */
export function extractMenuCategories(items: readonly FilterableMenuItem[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const raw = getMenuItemCategory(item);
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(raw);
    }
  }
  return result;
}

export function getMenuItemPrice(item: FilterableMenuItem): number {
  const val = Number(item.rt ?? item.price ?? 0);
  return Number.isFinite(val) ? val : 0;
}

export function isMenuItemInStock(item: FilterableMenuItem): boolean {
  if (item.stockQty === undefined) return true;
  return Number(item.stockQty) > 0;
}

export function isFavoriteItem(
  item: FilterableMenuItem,
  favoriteNames?: ReadonlySet<string> | readonly string[],
): boolean {
  if (!favoriteNames) return false;
  const key = normalizeItemName(getMenuItemName(item));
  if (!key) return false;
  if (favoriteNames instanceof Set) {
    return favoriteNames.has(key);
  }
  return (favoriteNames as readonly string[]).some((name) => normalizeItemName(name) === key);
}

export function matchesCustomFilter(
  item: FilterableMenuItem,
  chip: CustomFilterChip,
): boolean {
  const itemCat = normalizeItemName(getMenuItemCategory(item));
  const itemName = normalizeItemName(getMenuItemName(item));

  const categoryMatch = chip.categories.some(
    (cat) => normalizeItemName(cat) === itemCat && itemCat.length > 0,
  );
  if (categoryMatch) return true;

  const keywordMatch = chip.keywords.some((rawKw) => {
    const kw = normalizeItemName(rawKw);
    if (!kw) return false;
    return itemName.includes(kw) || itemCat.includes(kw);
  });
  return keywordMatch;
}

/**
 * Pure filter for QuickMess menu lists.
 * Combines search query, favorites-only, in-stock-only, and price cap filters.
 */
export function filterMenuItems<T extends FilterableMenuItem>(
  items: readonly T[],
  criteria: MenuFilterCriteria,
): T[] {
  const q = normalizeItemName(criteria.query);
  const categoryKey = normalizeItemName(criteria.category);
  const filterByCategory = Boolean(categoryKey && categoryKey !== 'all');
  const favSet =
    criteria.favoriteNames instanceof Set
      ? criteria.favoriteNames
      : new Set(Array.from(criteria.favoriteNames ?? [], (n) => normalizeItemName(n)));
  const maxPrice = criteria.maxPrice ?? null;

  const matched = items.filter((item) => {
    const name = normalizeItemName(getMenuItemName(item));

    if (criteria.favoritesOnly && (!name || !favSet.has(name))) {
      return false;
    }

    if (criteria.inStockOnly && !isMenuItemInStock(item)) {
      return false;
    }

    if (filterByCategory) {
      if (normalizeItemName(getMenuItemCategory(item)) !== categoryKey) {
        return false;
      }
    }

    if (criteria.customFilter) {
      if (!matchesCustomFilter(item, criteria.customFilter)) {
        return false;
      }
    }

    if (criteria.dietary && criteria.dietary !== 'all') {
      if (classifyDietary(item) !== criteria.dietary) return false;
    }

    if (maxPrice !== null) {
      const price = getMenuItemPrice(item);
      if (price > maxPrice) return false;
    }

    if (q && !name.includes(q)) {
      return false;
    }

    return true;
  });

  if (!q) return matched;

  // Name-first ranking: exact match -> prefix match -> substring match
  const exact: T[] = [];
  const prefix: T[] = [];
  const contains: T[] = [];
  for (const item of matched) {
    const name = normalizeItemName(getMenuItemName(item));
    if (name === q) {
      exact.push(item);
    } else if (name.startsWith(q)) {
      prefix.push(item);
    } else {
      contains.push(item);
    }
  }
  return [...exact, ...prefix, ...contains];
}

export interface ItemPurchaseStat {
  count: number;
  lastPurchasedMs: number;
}

export type ItemPurchaseStatsMap = ReadonlyMap<string, ItemPurchaseStat>;

/**
 * Surfaces starred favorites first, then previously purchased items in the active slot
 * (ranked by frequency -> recency), then never-ordered items in their default order.
 */
export function sortFavoritesAndPurchaseRank<T extends FilterableMenuItem>(
  items: readonly T[],
  favoriteNames?: ReadonlySet<string> | readonly string[],
  purchaseStats?: ItemPurchaseStatsMap,
): T[] {
  const rankCompare = (a: T, b: T): number => {
    if (!purchaseStats || purchaseStats.size === 0) return 0;
    const sa = purchaseStats.get(normalizeItemName(getMenuItemName(a)));
    const sb = purchaseStats.get(normalizeItemName(getMenuItemName(b)));
    const ca = sa?.count ?? 0;
    const cb = sb?.count ?? 0;
    if (cb !== ca) return cb - ca;
    const ta = sa?.lastPurchasedMs ?? 0;
    const tb = sb?.lastPurchasedMs ?? 0;
    return tb - ta;
  };

  const favs: T[] = [];
  const purchased: T[] = [];
  const rest: T[] = [];

  for (const item of items) {
    if (favoriteNames && isFavoriteItem(item, favoriteNames)) {
      favs.push(item);
    } else {
      const stat = purchaseStats?.get(normalizeItemName(getMenuItemName(item)));
      if (stat && stat.count > 0) {
        purchased.push(item);
      } else {
        rest.push(item);
      }
    }
  }

  if (purchaseStats && purchaseStats.size > 0) {
    favs.sort(rankCompare);
    purchased.sort(rankCompare);
  }

  return [...favs, ...purchased, ...rest];
}

/**
 * Surfaces starred favorites first while preserving relative order inside each group.
 */
export function sortFavoritesFirst<T extends FilterableMenuItem>(
  items: readonly T[],
  favoriteNames?: ReadonlySet<string> | readonly string[],
): T[] {
  if (!favoriteNames) return [...items];
  const favs: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (isFavoriteItem(item, favoriteNames)) {
      favs.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...favs, ...rest];
}
