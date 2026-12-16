import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDemoMode } from '../stores/demoStore';
import { scopedAccountKey } from './accountScope';
import { getSyncedUtcDate, registerSessionResetListener } from './api';
import { createCachedValueStore } from './prefsCache';

const NICKNAME_BASE_KEY = 'user_nickname_v1';
const ALLOWANCE_END_DAY_BASE_KEY = 'quickmess_allowance_end_v1';

let cachedAllowanceEndDay: number | null = null;
let cachedPrivacyMode = false;

function currentMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

const nicknamePrefStore = createCachedValueStore<string>(
  async () => {
    try {
      const raw = await AsyncStorage.getItem(scopedAccountKey(NICKNAME_BASE_KEY));
      return raw ? raw.trim() : '';
    } catch {
      return '';
    }
  },
  async (nickname) => {
    if (isDemoMode()) return;
    try {
      const key = scopedAccountKey(NICKNAME_BASE_KEY);
      const clean = nickname.trim();
      if (!clean) {
        await AsyncStorage.removeItem(key);
      } else {
        await AsyncStorage.setItem(key, clean);
      }
    } catch {
      // Non-fatal
    }
  },
);

const allowanceEndDayStore = createCachedValueStore<number | null>(
  async () => {
    try {
      const raw = await AsyncStorage.getItem(scopedAccountKey(ALLOWANCE_END_DAY_BASE_KEY));
      if (!raw) {
        cachedAllowanceEndDay = null;
        return null;
      }
      const parsed = JSON.parse(raw) as { monthKey?: string; endDay?: number };
      const now = getSyncedUtcDate();
      if (parsed.monthKey !== currentMonthKey(now) || typeof parsed.endDay !== 'number') {
        cachedAllowanceEndDay = null;
        return null;
      }
      cachedAllowanceEndDay = parsed.endDay;
      return parsed.endDay;
    } catch {
      return null;
    }
  },
  async (endDay) => {
    cachedAllowanceEndDay = endDay;
    if (isDemoMode()) return;
    try {
      const key = scopedAccountKey(ALLOWANCE_END_DAY_BASE_KEY);
      if (endDay === null) {
        await AsyncStorage.removeItem(key);
      } else {
        const now = getSyncedUtcDate();
        await AsyncStorage.setItem(
          key,
          JSON.stringify({ monthKey: currentMonthKey(now), endDay }),
        );
      }
    } catch {
      // Non-fatal
    }
  },
);

registerSessionResetListener(() => {
  cachedAllowanceEndDay = null;
  nicknamePrefStore.reset();
  allowanceEndDayStore.reset();
});

export async function getNicknamePref(): Promise<string> {
  return nicknamePrefStore.get();
}

export async function setNicknamePref(nickname: string): Promise<void> {
  await nicknamePrefStore.set(nickname.trim());
}

export async function getAllowanceEndDayPref(): Promise<number | null> {
  return allowanceEndDayStore.get();
}

export async function setAllowanceEndDayPref(endDay: number | null): Promise<void> {
  await allowanceEndDayStore.set(endDay);
}

export function getCachedAllowanceEndDay(): number | null {
  return cachedAllowanceEndDay;
}

export function getPrivacyModeCache(): boolean {
  return cachedPrivacyMode;
}

export function setPrivacyModeCache(enabled: boolean): void {
  cachedPrivacyMode = enabled;
}

export async function invalidateAndReloadPrefs(): Promise<void> {
  nicknamePrefStore.reset();
  allowanceEndDayStore.reset();
  await Promise.all([getNicknamePref(), getAllowanceEndDayPref()]);
}
