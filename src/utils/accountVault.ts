import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { isDemoMode } from '../stores/demoStore';
import {
  migrateLegacyKeysForAccount,
  registerActiveRegNoGetter,
  removeScopedAccountData,
} from './accountScope';

export const ACCOUNT_VAULT_STORAGE_KEY = 'quickmess_accounts_vault_v1';
export const SESSION_STORAGE_KEY = 'sessionData';

const USE_SECURE_STORE = Platform.OS === 'android' || Platform.OS === 'ios';

export interface StoredAccount {
  regNo: string;
  internalId: string;
  logId: string;
  name: string;
  outLetId: string;
  pin: string;
  lastBalance?: number;
  lastDailyAllowance?: number;
  lastUsedAt: number;
}

export interface AccountVault {
  activeRegNo: string | null;
  accounts: StoredAccount[];
}

export type AccountSwitchListener = (newRegNo: string | null) => void;

let vaultState: AccountVault = {
  activeRegNo: null,
  accounts: [],
};

let accountSwitchEpoch = 0;
const accountSwitchListeners = new Set<AccountSwitchListener>();

function normalizeAccount(raw: Partial<StoredAccount> | null | undefined): StoredAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const regNo = typeof raw.regNo === 'string' ? raw.regNo.trim() : '';
  const internalId = typeof raw.internalId === 'string' ? raw.internalId.trim() : '';
  if (!internalId) return null;
  const account: StoredAccount = {
    regNo,
    internalId,
    logId: typeof raw.logId === 'string' && raw.logId ? raw.logId : '1',
    name: typeof raw.name === 'string' ? raw.name : '',
    outLetId: typeof raw.outLetId === 'string' && raw.outLetId ? raw.outLetId : '2',
    pin: typeof raw.pin === 'string' ? raw.pin : '',
    lastUsedAt:
      typeof raw.lastUsedAt === 'number' && Number.isFinite(raw.lastUsedAt)
        ? raw.lastUsedAt
        : Date.now(),
  };
  if (typeof raw.lastBalance === 'number' && Number.isFinite(raw.lastBalance)) {
    account.lastBalance = raw.lastBalance;
  }
  if (typeof raw.lastDailyAllowance === 'number' && Number.isFinite(raw.lastDailyAllowance)) {
    account.lastDailyAllowance = raw.lastDailyAllowance;
  }
  return account;
}

function accountKey(acct: Pick<StoredAccount, 'regNo' | 'internalId'>): string {
  return (acct.regNo || acct.internalId).trim();
}

async function readSecret(key: string): Promise<string | null> {
  if (USE_SECURE_STORE) {
    let val: string | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        val = await SecureStore.getItemAsync(key);
        break;
      } catch (readErr) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 60));
        } else {
          console.warn(`SecureStore read failed for ${key}`, readErr);
        }
      }
    }
    return val;
  }
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function writeSecret(key: string, value: string): Promise<void> {
  if (USE_SECURE_STORE) {
    await SecureStore.setItemAsync(key, value);
    await AsyncStorage.removeItem(key).catch(() => {});
  } else {
    await AsyncStorage.setItem(key, value);
  }
}

async function deleteSecret(key: string): Promise<void> {
  if (USE_SECURE_STORE) {
    await SecureStore.deleteItemAsync(key).catch(() => {});
  }
  await AsyncStorage.removeItem(key).catch(() => {});
}

async function persistVault(next: AccountVault): Promise<void> {
  vaultState = next;
  try {
    await writeSecret(ACCOUNT_VAULT_STORAGE_KEY, JSON.stringify(next));
  } catch (e) {
    console.error('Failed to persist account vault', e);
  }
}

export async function syncLegacySessionData(account: StoredAccount | null): Promise<void> {
  try {
    if (!account) {
      await deleteSecret(SESSION_STORAGE_KEY);
      return;
    }
    const legacyPayload = {
      regNo: account.regNo,
      internalId: account.internalId,
      logId: account.logId,
      name: account.name,
      outLetId: account.outLetId || '2',
      pin: account.pin,
    };
    await writeSecret(SESSION_STORAGE_KEY, JSON.stringify(legacyPayload));
  } catch (e) {
    console.error('Failed to sync sessionData', e);
  }
}

function parseVault(raw: string | null): AccountVault | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AccountVault>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.accounts)) {
      return null;
    }
    const seen = new Set<string>();
    const accounts: StoredAccount[] = [];
    for (const item of parsed.accounts) {
      const normalized = normalizeAccount(item);
      if (!normalized) continue;
      const k = accountKey(normalized);
      if (seen.has(k)) continue;
      seen.add(k);
      accounts.push(normalized);
    }
    const activeRegNo =
      typeof parsed.activeRegNo === 'string' && parsed.activeRegNo.trim()
        ? parsed.activeRegNo.trim()
        : null;
    return { activeRegNo, accounts };
  } catch {
    return null;
  }
}

/**
 * Loads the multi-account vault from SecureStore (or AsyncStorage on web).
 * If no vault exists yet, automatically migrates legacy `sessionData` into the vault
 * and copies legacy un-namespaced user keys into `${baseKey}::${regNo}`.
 */
export async function loadVaultAsync(): Promise<AccountVault> {
  try {
    const rawVault = await readSecret(ACCOUNT_VAULT_STORAGE_KEY);
    const parsedVault = parseVault(rawVault);

    if (parsedVault) {
      // Ensure activeRegNo points at an existing account if one is present
      if (
        parsedVault.activeRegNo &&
        !parsedVault.accounts.some((a) => accountKey(a) === parsedVault.activeRegNo)
      ) {
        const sorted = [...parsedVault.accounts].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
        parsedVault.activeRegNo = sorted[0] ? accountKey(sorted[0]) : null;
      }
      vaultState = parsedVault;

      const active = getActiveAccount();
      if (active) {
        await migrateLegacyKeysForAccount(active.regNo || active.internalId);
      }
      return vaultState;
    }

    // Seamless first-run migration from legacy sessionData
    let legacyRaw = await readSecret(SESSION_STORAGE_KEY);
    if (!legacyRaw && USE_SECURE_STORE) {
      // Fallback: check legacy plaintext AsyncStorage sessionData
      legacyRaw = await AsyncStorage.getItem(SESSION_STORAGE_KEY).catch(() => null);
    }

    if (legacyRaw) {
      try {
        const parsedLegacy = normalizeAccount(JSON.parse(legacyRaw));
        if (parsedLegacy) {
          const activeId = accountKey(parsedLegacy);
          const migrated: AccountVault = {
            activeRegNo: activeId,
            accounts: [parsedLegacy],
          };
          await persistVault(migrated);
          await syncLegacySessionData(parsedLegacy);
          await migrateLegacyKeysForAccount(parsedLegacy.regNo || parsedLegacy.internalId);
          return migrated;
        }
      } catch (e) {
        console.warn('Failed to parse legacy sessionData during vault migration', e);
      }
    }

    vaultState = { activeRegNo: null, accounts: [] };
    return vaultState;
  } catch (e) {
    console.error('Failed to load account vault', e);
    return vaultState;
  }
}

export function getSavedAccounts(): StoredAccount[] {
  return [...vaultState.accounts]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map((a) => ({ ...a }));
}

export function getActiveAccount(): StoredAccount | null {
  if (!vaultState.activeRegNo) return null;
  const found = vaultState.accounts.find((a) => accountKey(a) === vaultState.activeRegNo);
  return found ? { ...found } : null;
}

export function getActiveRegNo(): string {
  const active = getActiveAccount();
  return active ? active.regNo || active.internalId : '';
}

registerActiveRegNoGetter(getActiveRegNo);

export function getAccountSwitchEpoch(): number {
  return accountSwitchEpoch;
}

export function bumpAccountSwitchEpoch(): number {
  accountSwitchEpoch += 1;
  return accountSwitchEpoch;
}

export function registerAccountSwitchListener(listener: AccountSwitchListener): () => void {
  accountSwitchListeners.add(listener);
  return () => {
    accountSwitchListeners.delete(listener);
  };
}

export function notifyAccountSwitchListeners(newRegNo: string | null): void {
  for (const listener of accountSwitchListeners) {
    try {
      listener(newRegNo);
    } catch {
      // Non-fatal
    }
  }
}

export async function upsertAndActivateAccount(
  input: Omit<StoredAccount, 'lastUsedAt' | 'outLetId'> & { outLetId?: string; lastUsedAt?: number },
): Promise<StoredAccount> {
  const key = accountKey(input);
  const existing = vaultState.accounts.find((a) => accountKey(a) === key);
  const now = input.lastUsedAt ?? Date.now();

  const merged: StoredAccount = {
    regNo: input.regNo.trim(),
    internalId: input.internalId.trim(),
    logId: input.logId || existing?.logId || '1',
    name: input.name || existing?.name || '',
    outLetId: input.outLetId || existing?.outLetId || '2',
    pin: input.pin || existing?.pin || '',
    lastUsedAt: now,
    ...(typeof input.lastBalance === 'number'
      ? { lastBalance: input.lastBalance }
      : existing?.lastBalance !== undefined
        ? { lastBalance: existing.lastBalance }
        : {}),
    ...(typeof input.lastDailyAllowance === 'number'
      ? { lastDailyAllowance: input.lastDailyAllowance }
      : existing?.lastDailyAllowance !== undefined
        ? { lastDailyAllowance: existing.lastDailyAllowance }
        : {}),
  };

  const nextAccounts = vaultState.accounts.filter((a) => accountKey(a) !== key);
  nextAccounts.push(merged);

  await persistVault({
    activeRegNo: key,
    accounts: nextAccounts,
  });
  await syncLegacySessionData(merged);
  await migrateLegacyKeysForAccount(merged.regNo || merged.internalId);
  return { ...merged };
}

export async function activateAccountInVault(regNo: string): Promise<StoredAccount | null> {
  const targetKey = regNo.trim();
  const existing = vaultState.accounts.find((a) => accountKey(a) === targetKey);
  if (!existing) return null;

  const updated: StoredAccount = {
    ...existing,
    lastUsedAt: Date.now(),
  };

  const nextAccounts = vaultState.accounts.map((a) =>
    accountKey(a) === targetKey ? updated : a,
  );

  await persistVault({
    activeRegNo: targetKey,
    accounts: nextAccounts,
  });
  await syncLegacySessionData(updated);
  return { ...updated };
}

export async function updateActiveAccountBalanceSnapshot(
  balance: number,
  dailyAllowance?: number,
): Promise<void> {
  if (isDemoMode()) return;
  if (!Number.isFinite(balance)) return;
  const activeKey = vaultState.activeRegNo;
  if (!activeKey) return;

  const idx = vaultState.accounts.findIndex((a) => accountKey(a) === activeKey);
  if (idx < 0) return;

  const current = vaultState.accounts[idx];
  const roundedBal = Number(balance.toFixed(2));
  const hasDaily = typeof dailyAllowance === 'number' && Number.isFinite(dailyAllowance);
  const roundedDaily = hasDaily ? Number(dailyAllowance.toFixed(2)) : current.lastDailyAllowance;

  if (
    current.lastBalance === roundedBal &&
    current.lastDailyAllowance === roundedDaily
  ) {
    return;
  }

  const updated: StoredAccount = {
    ...current,
    lastBalance: roundedBal,
    ...(roundedDaily !== undefined ? { lastDailyAllowance: roundedDaily } : {}),
  };

  const nextAccounts = [...vaultState.accounts];
  nextAccounts[idx] = updated;
  await persistVault({
    ...vaultState,
    accounts: nextAccounts,
  });
}

export async function removeAccount(
  regNo: string,
  hooks?: {
    onActivated?: (nextAccount: StoredAccount) => Promise<void> | void;
    onCleared?: () => Promise<void> | void;
  },
): Promise<{ nextActiveRegNo: string | null }> {
  const targetKey = regNo.trim();
  const targetAccount = vaultState.accounts.find((a) => accountKey(a) === targetKey);
  const wasActive = vaultState.activeRegNo === targetKey;

  const remaining = vaultState.accounts.filter((a) => accountKey(a) !== targetKey);
  const sortedRemaining = [...remaining].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  const nextActive = wasActive ? (sortedRemaining[0] ?? null) : getActiveAccount();
  const nextActiveRegNo = nextActive ? accountKey(nextActive) : null;

  await persistVault({
    activeRegNo: nextActiveRegNo,
    accounts: remaining,
  });

  // Delete only the removed account's scoped keys & cache entries
  await removeScopedAccountData(
    targetAccount?.regNo || targetKey,
    targetAccount?.internalId,
  );

  if (wasActive) {
    if (nextActive) {
      await syncLegacySessionData(nextActive);
      await hooks?.onActivated?.({ ...nextActive });
    } else {
      await syncLegacySessionData(null);
      await hooks?.onCleared?.();
    }
  }

  return { nextActiveRegNo };
}

/**
 * Helper used when wiping/signing out the current session while keeping vault awareness clean.
 */
export async function clearVaultActiveSession(): Promise<void> {
  await persistVault({
    ...vaultState,
    activeRegNo: null,
  });
  await syncLegacySessionData(null);
}
