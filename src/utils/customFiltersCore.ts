/**
 * Pure custom-filter types and validation, free of React Native imports so that
 * backupCore.ts and the node test suites can use them. Storage lives in customFilters.ts.
 */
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

export function cleanStringList(input: readonly unknown[], lowerCase = false): string[] {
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
