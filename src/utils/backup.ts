import AsyncStorage from '@react-native-async-storage/async-storage';
import { USER_SCOPED_BASE_KEYS, scopedAccountKey } from './accountScope';
import {
  ALLOWED_BACKUP_KEYS,
  buildBackupPayload,
  validateBackupPayload,
  type AllowedBackupKey,
  type BackupValidationResult,
} from './backupCore';

export {
  ALLOWED_BACKUP_KEYS,
  BACKUP_SCHEMA_VERSION,
  buildBackupPayload,
  validateBackupPayload,
  type AllowedBackupKey,
  type BackupValidationResult,
  type QuickMessBackupPayload,
} from './backupCore';

const SCOPED_BACKUP_KEY_SET = new Set<string>(USER_SCOPED_BASE_KEYS);

function storageKeyForBackup(key: AllowedBackupKey): string {
  return SCOPED_BACKUP_KEY_SET.has(key) ? scopedAccountKey(key) : key;
}

/**
 * Exports non-sensitive preferences, learned slot data, and presets as JSON.
 * Reads the active account's scoped keys for user-specific data and global keys otherwise.
 * Explicitly NEVER reads or includes sessionData or SecureStore credentials.
 */
export async function exportBackupJson(): Promise<string> {
  const storageKeys = ALLOWED_BACKUP_KEYS.map((k) => storageKeyForBackup(k));
  const pairs = await AsyncStorage.multiGet(storageKeys);
  const byStorageKey = new Map<string, string | null>(pairs);
  const rawEntries: Record<string, string | null> = {};
  for (let i = 0; i < ALLOWED_BACKUP_KEYS.length; i += 1) {
    const baseKey = ALLOWED_BACKUP_KEYS[i];
    rawEntries[baseKey] = byStorageKey.get(storageKeys[i]) ?? null;
  }
  return buildBackupPayload(rawEntries);
}

/**
 * Strictly validates backup JSON and writes only allowed non-sensitive keys
 * back to AsyncStorage (scoped to the active account for user-specific keys).
 */
export async function validateAndRestoreBackup(rawJson: string): Promise<BackupValidationResult> {
  const validation = validateBackupPayload(rawJson);
  if (!validation.ok) {
    return validation;
  }

  const pairsToWrite: [string, string][] = validation.restoredKeys.map((key) => [
    storageKeyForBackup(key),
    validation.entries[key] ?? '',
  ]);

  if (pairsToWrite.length > 0) {
    await AsyncStorage.multiSet(pairsToWrite);
  }

  return validation;
}
