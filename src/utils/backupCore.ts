import { validateCustomFilterChip } from './customFiltersCore';

export const BACKUP_SCHEMA_VERSION = 1;

/**
 * Strictly non-sensitive keys permitted in QuickMess JSON backups.
 * NEVER add sessionData, PINs, tokens, or SecureStore keys here.
 */
export const ALLOWED_BACKUP_KEYS = [
  'user_nickname_v1',
  'quickmess_allowance_end_v1',
  'quickmess_favorites_v1',
  'quickmess_custom_filters_v1',
  'quickmess_reduce_motion_v1',
] as const;

export type AllowedBackupKey = (typeof ALLOWED_BACKUP_KEYS)[number];

const ALLOWED_KEY_SET = new Set<string>(ALLOWED_BACKUP_KEYS);

export interface QuickMessBackupPayload {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  data: Partial<Record<AllowedBackupKey, string>>;
}

export function buildBackupPayload(
  rawEntries: Record<string, string | null | undefined>,
  exportedAt: string = new Date().toISOString(),
): string {
  const data: Partial<Record<AllowedBackupKey, string>> = {};
  for (const key of ALLOWED_BACKUP_KEYS) {
    const val = rawEntries[key];
    if (typeof val === 'string') {
      data[key] = val;
    }
  }
  const payload: QuickMessBackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    data,
  };
  return JSON.stringify(payload, null, 2);
}

export type BackupValidationResult =
  | { ok: true; entries: Partial<Record<AllowedBackupKey, string>>; restoredKeys: AllowedBackupKey[] }
  | { ok: false; error: string };

export function validateBackupPayload(rawJson: string): BackupValidationResult {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Backup JSON is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please paste the full backup text.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup payload must be a JSON object.' };
  }

  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schemaVersion: ${String(record.schemaVersion)}. Expected ${BACKUP_SCHEMA_VERSION}.`,
    };
  }

  if (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)) {
    return { ok: false, error: 'Backup payload is missing a valid "data" object.' };
  }

  const dataRecord = record.data as Record<string, unknown>;
  const keys = Object.keys(dataRecord);

  // Reject any unknown or credential-like keys strictly.
  for (const key of keys) {
    if (!ALLOWED_KEY_SET.has(key)) {
      return {
        ok: false,
        error: `Backup rejected: contains disallowed or unknown key "${key}".`,
      };
    }
  }

  const entries: Partial<Record<AllowedBackupKey, string>> = {};
  const restoredKeys: AllowedBackupKey[] = [];

  for (const key of keys as AllowedBackupKey[]) {
    const val = dataRecord[key];
    if (typeof val !== 'string') {
      return { ok: false, error: `Invalid value for "${key}": expected a string.` };
    }

    if (key === 'user_nickname_v1') {
      if (val.length > 64) {
        return { ok: false, error: 'Nickname value in backup is too long.' };
      }
      entries[key] = val.trim();
    } else if (key === 'quickmess_allowance_end_v1') {
      try {
        const inner = JSON.parse(val) as Record<string, unknown>;
        if (
          !inner ||
          typeof inner !== 'object' ||
          typeof inner.monthKey !== 'string' ||
          typeof inner.endDay !== 'number' ||
          !Number.isFinite(inner.endDay)
        ) {
          return { ok: false, error: 'Invalid "quickmess_allowance_end_v1" data in backup.' };
        }
        entries[key] = val;
      } catch {
        return { ok: false, error: 'Malformed JSON in "quickmess_allowance_end_v1".' };
      }
    } else if (key === 'quickmess_favorites_v1') {
      try {
        const inner = JSON.parse(val);
        if (!Array.isArray(inner) || inner.some((item) => typeof item !== 'string')) {
          return { ok: false, error: 'Invalid "quickmess_favorites_v1": expected an array of strings.' };
        }
        entries[key] = JSON.stringify(
          Array.from(new Set(inner.map((s) => s.trim().toLowerCase()).filter(Boolean))),
        );
      } catch {
        return { ok: false, error: 'Malformed JSON in "quickmess_favorites_v1".' };
      }
    } else if (key === 'quickmess_reduce_motion_v1') {
      if (val !== 'true' && val !== 'false') {
        return { ok: false, error: 'Invalid "quickmess_reduce_motion_v1": expected "true" or "false".' };
      }
      entries[key] = val;
    } else if (key === 'quickmess_custom_filters_v1') {
      try {
        const inner = JSON.parse(val);
        if (!Array.isArray(inner)) {
          return { ok: false, error: 'Invalid "quickmess_custom_filters_v1": expected an array.' };
        }
        const valid = [];
        for (const item of inner) {
          const chip = validateCustomFilterChip(item);
          if (!chip) {
            return { ok: false, error: 'Invalid custom filter chip entry found in backup.' };
          }
          valid.push(chip);
        }
        entries[key] = JSON.stringify(valid);
      } catch {
        return { ok: false, error: 'Malformed JSON in "quickmess_custom_filters_v1".' };
      }
    }

    restoredKeys.push(key);
  }

  return { ok: true, entries, restoredKeys };
}
