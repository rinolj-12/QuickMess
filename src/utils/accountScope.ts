import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * User-specific AsyncStorage base keys that are isolated per account via `${baseKey}::${regNo}`.
 */
export const USER_SCOPED_BASE_KEYS = [
  'user_nickname_v1',
  'quickmess_allowance_end_v1',
  'includeToday',
  'quickmess_favorites_v1',
  'quickmess_custom_filters_v1',
] as const;

export type UserScopedBaseKey = (typeof USER_SCOPED_BASE_KEYS)[number];

/**
 * Device-global AsyncStorage keys that are preserved across account switches and sign-outs.
 */
export const DEVICE_GLOBAL_KEYS = [
  'appTheme',
  'appAmoledDark',
  'appAccent',
  'quickmess_haptics_enabled_v1',
  'quickmess_haptics_intensity_v1',
  'quickmess_reduce_motion_v1',
  'autoBrightness',
  'showBrightnessPrompt',
  'quickmess_privacy_balance_v1',
  'quickmess_discovered_categories_v1',
] as const;

let activeRegNoGetter: () => string = () => '';

/**
 * Registers a getter for the currently active account's regNo to avoid circular imports.
 */
export function registerActiveRegNoGetter(getter: () => string): void {
  activeRegNoGetter = getter;
}

export function getScopedActiveRegNo(): string {
  try {
    return activeRegNoGetter().trim();
  } catch {
    return '';
  }
}

/**
 * Returns a per-account namespaced AsyncStorage key (`${baseKey}::${regNo}`).
 * Falls back to `baseKey` if no regNo is provided or currently active.
 */
export function scopedAccountKey(baseKey: string, regNo?: string): string {
  const effective = (regNo ?? getScopedActiveRegNo()).trim();
  if (!effective) return baseKey;
  return `${baseKey}::${effective}`;
}

/**
 * One-time zero-loss migration: copies any existing un-namespaced user keys into
 * `${baseKey}::${regNo}` (without overwriting an already-migrated scoped value),
 * then removes the legacy un-namespaced key.
 */
export async function migrateLegacyKeysForAccount(regNo: string): Promise<void> {
  const cleanRegNo = regNo.trim();
  if (!cleanRegNo) return;

  try {
    const allKeys = [...USER_SCOPED_BASE_KEYS];
    const scopedKeys = allKeys.map((k) => scopedAccountKey(k, cleanRegNo));
    const pairs = await AsyncStorage.multiGet([...allKeys, ...scopedKeys]);

    const valueMap = new Map<string, string | null>();
    for (const [k, v] of pairs) {
      valueMap.set(k, v);
    }

    const toSet: [string, string][] = [];
    const toRemove: string[] = [];

    for (const baseKey of allKeys) {
      const legacyVal = valueMap.get(baseKey);
      if (legacyVal === null || legacyVal === undefined) continue;
      const scopedKey = scopedAccountKey(baseKey, cleanRegNo);
      const existingScoped = valueMap.get(scopedKey);
      if (existingScoped === null || existingScoped === undefined) {
        toSet.push([scopedKey, legacyVal]);
      }
      toRemove.push(baseKey);
    }

    if (toSet.length > 0) {
      await AsyncStorage.multiSet(toSet);
    }
    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove);
    }
  } catch (e) {
    console.warn('Failed to migrate legacy account keys', e);
  }
}

/**
 * Removes only the specified account's namespaced AsyncStorage keys and any `cache_` keys
 * clearly tied to that account's regNo or internalId. Device-global keys and other accounts'
 * scoped keys are never touched.
 */
export async function removeScopedAccountData(
  regNo: string,
  internalId?: string,
): Promise<void> {
  const cleanRegNo = regNo.trim();
  const cleanInternalId = (internalId ?? '').trim();
  if (!cleanRegNo && !cleanInternalId) return;

  try {
    const deviceGlobalSet = new Set<string>(DEVICE_GLOBAL_KEYS);
    const toRemove = new Set<string>();

    if (cleanRegNo) {
      for (const baseKey of USER_SCOPED_BASE_KEYS) {
        toRemove.add(scopedAccountKey(baseKey, cleanRegNo));
      }
    }

    const allKeys = await AsyncStorage.getAllKeys();
    for (const k of allKeys) {
      if (deviceGlobalSet.has(k)) continue;
      if (cleanRegNo && k.endsWith(`::${cleanRegNo}`)) {
        toRemove.add(k);
        continue;
      }
      if (k.startsWith('cache_')) {
        if (cleanRegNo && k.includes(`rno=${cleanRegNo}`)) {
          toRemove.add(k);
        } else if (cleanInternalId && k.includes(`MobileNo:'${cleanInternalId}'`)) {
          toRemove.add(k);
        }
      }
    }

    if (toRemove.size > 0) {
      await AsyncStorage.multiRemove(Array.from(toRemove));
    }
  } catch (e) {
    console.warn('Failed to remove scoped account data', e);
  }
}
