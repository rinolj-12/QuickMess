import { demoStore, isDemoMode } from '../stores/demoStore';
import {
  activateAccountInVault,
  bumpAccountSwitchEpoch,
  getActiveAccount,
  notifyAccountSwitchListeners,
} from './accountVault';
import {
  getIncludeTodayPref,
  resetApiInMemoryForSwitch,
  setSessionInMemory,
} from './api';
import { isManualCheckoutActive } from './checkoutLock';
import { loadCustomFilters, resetCustomFiltersCache } from './customFilters';
import { loadFavorites, resetFavoritesCache } from './favorites';
import { resetOrdersStore } from './ordersStore';
import { getAllowanceEndDayPref, getNicknamePref } from './prefs';
import { resetWalletStore } from './walletStore';

export interface CanSwitchAccountResult {
  ok: boolean;
  reason?: 'CHECKOUT_ACTIVE';
}

/**
 * Checks whether switching accounts is currently safe.
 * Blocks when manual checkout is active.
 */
export function canSwitchAccount(): CanSwitchAccountResult {
  if (isManualCheckoutActive()) {
    return { ok: false, reason: 'CHECKOUT_ACTIVE' };
  }
  return { ok: true };
}

/**
 * Safely switches the active QuickMess account with strict in-memory and storage isolation.
 */
export async function switchAccount(
  targetRegNo: string,
): Promise<{ ok: boolean; error?: string }> {
  const cleanTarget = targetRegNo.trim();
  if (!cleanTarget) {
    return { ok: false, error: 'Invalid target account.' };
  }

  const safety = canSwitchAccount();
  if (!safety.ok) {
    return { ok: false, error: 'Finish your active checkout before switching accounts.' };
  }

  if (isDemoMode()) {
    demoStore.disable();
  }

  bumpAccountSwitchEpoch();

  const nextAccount = await activateAccountInVault(cleanTarget);
  if (!nextAccount) {
    return { ok: false, error: 'Saved account not found in vault.' };
  }

  resetApiInMemoryForSwitch();
  resetFavoritesCache();
  resetCustomFiltersCache();
  resetOrdersStore();
  resetWalletStore();

  setSessionInMemory(nextAccount);

  await Promise.allSettled([
    loadFavorites(),
    loadCustomFilters(),
    getIncludeTodayPref(),
    getAllowanceEndDayPref(),
    getNicknamePref(),
  ]);

  notifyAccountSwitchListeners(nextAccount.regNo || nextAccount.internalId);

  return { ok: true };
}

/**
 * Resets in-memory stores and re-hydrates per-account data immediately after
 * a newly logged-in account is saved via setSession() in Add Account mode.
 */
export async function finalizeAddedAccountSwitch(): Promise<void> {
  if (isDemoMode()) {
    demoStore.disable();
  }
  bumpAccountSwitchEpoch();

  const active = getActiveAccount();
  resetApiInMemoryForSwitch();
  resetFavoritesCache();
  resetCustomFiltersCache();
  resetOrdersStore();
  resetWalletStore();

  setSessionInMemory(active);

  await Promise.allSettled([
    loadFavorites(),
    loadCustomFilters(),
    getIncludeTodayPref(),
    getAllowanceEndDayPref(),
    getNicknamePref(),
  ]);

  notifyAccountSwitchListeners(active ? active.regNo || active.internalId : null);
}
