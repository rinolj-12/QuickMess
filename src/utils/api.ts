import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createOrderItemsCache } from './orderItemsCacheCore';
import { createCachedValueStore } from './prefsCache';
import { demoStore, isDemoMode } from '../stores/demoStore';
import { removeScopedAccountData, scopedAccountKey } from './accountScope';
import {
  clearVaultActiveSession,
  getActiveAccount,
  loadVaultAsync,
  upsertAndActivateAccount,
  type StoredAccount,
} from './accountVault';

export {
  getSavedAccounts,
  getActiveAccount,
  getAccountSwitchEpoch,
  registerAccountSwitchListener,
  updateActiveAccountBalanceSnapshot,
  type StoredAccount,
  type AccountVault,
} from './accountVault';

const SESSION_STORAGE_KEY = 'sessionData';
const USE_SECURE_STORE = Platform.OS === 'android' || Platform.OS === 'ios';

const sessionResetListeners = new Set<() => void>();
export function registerSessionResetListener(listener: () => void): () => void {
  sessionResetListeners.add(listener);
  return () => {
    sessionResetListeners.delete(listener);
  };
}

let sessionData = {
  regNo: '',
  internalId: '',
  logId: '',
  name: '',
  outLetId: '2',
  pin: '',
};

export const setSessionInMemory = (account: StoredAccount | null) => {
  if (!account) {
    sessionData = { regNo: '', internalId: '', logId: '', name: '', outLetId: '2', pin: '' };
    return;
  }
  sessionData = {
    regNo: account.regNo,
    internalId: account.internalId,
    logId: account.logId || '1',
    name: account.name || '',
    outLetId: account.outLetId || '2',
    pin: account.pin || '',
  };
};

export const resetApiInMemoryForSwitch = () => {
  globalCart = {};
  globalMenuCache = {};
  needsBalanceReload = true;
  orderItemsCache.clearMemory();
  includeTodayPrefStore.reset();
  for (const listener of sessionResetListeners) {
    try {
      listener();
    } catch {
      // Non-fatal
    }
  }
};

export const loadSessionAsync = async () => {
  try {
    await loadVaultAsync();
    const active = getActiveAccount();
    if (active && active.internalId) {
      setSessionInMemory(active);
      return true;
    }
    setSessionInMemory(null);
    return false;
  } catch (e) {
    console.error('Failed to load session from storage', e);
  }
  return false;
};

export const setSession = async (regNo: string, internalId: string, logId: string, name: string = '', pin: string = '') => {
  const nextRegNo = regNo.trim();
  const nextInternalId = internalId.trim();
  const nextLogId = logId || '1';
  const nextName = name || (sessionData.regNo === nextRegNo ? sessionData.name : '');
  const nextPin = pin || (sessionData.regNo === nextRegNo ? sessionData.pin : '');

  sessionData = {
    regNo: nextRegNo,
    internalId: nextInternalId,
    logId: nextLogId,
    name: nextName,
    outLetId: sessionData.outLetId || '2',
    pin: nextPin,
  };

  try {
    await upsertAndActivateAccount(sessionData);
  } catch (e) {
    console.error('Failed to save session to vault', e);
  }
};

export const clearSessionAsync = async () => {
  const prevRegNo = sessionData.regNo;
  const prevInternalId = sessionData.internalId;

  setSessionInMemory(null);
  globalCart = {};
  globalMenuCache = {};
  needsBalanceReload = false;
  orderItemsCache.clearMemory();
  includeTodayPrefStore.reset();
  for (const listener of sessionResetListeners) {
    try {
      listener();
    } catch {
      // Non-fatal
    }
  }
  try {
    await clearVaultActiveSession();
    if (USE_SECURE_STORE) {
      await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY).catch(() => {});
    }
    if (prevRegNo || prevInternalId) {
      await removeScopedAccountData(prevRegNo, prevInternalId);
    }
  } catch {}
};

const brightnessPrefStore = createCachedValueStore<boolean>(
  async () => {
    try {
      const pref = await AsyncStorage.getItem('autoBrightness');
      return pref === 'true';
    } catch {
      return false;
    }
  },
  async (val) => {
    try {
      await AsyncStorage.setItem('autoBrightness', val ? 'true' : 'false');
    } catch {}
  },
);

const includeTodayPrefStore = createCachedValueStore<boolean>(
  async () => {
    try {
      const pref = await AsyncStorage.getItem(scopedAccountKey('includeToday'));
      return pref !== 'false';
    } catch {
      return true;
    }
  },
  async (val) => {
    try {
      await AsyncStorage.setItem(scopedAccountKey('includeToday'), val ? 'true' : 'false');
    } catch {}
  },
);

export const getBrightnessPref = () => brightnessPrefStore.get();
export const setBrightnessPref = (val: boolean) => brightnessPrefStore.set(val);

export const getIncludeTodayPref = () => includeTodayPrefStore.get();
export const setIncludeTodayPref = (val: boolean) => includeTodayPrefStore.set(val);

export const getSession = () => (isDemoMode() ? demoStore.getSession() : sessionData);

let globalCart: any = {};
let globalMenuCache: any = {};
let needsBalanceReload = false;

export const getCart = () => (isDemoMode() ? demoStore.getCart() : globalCart);
export const updateCart = (newCart: any) => {
  if (isDemoMode()) {
    demoStore.updateCart(newCart);
    return;
  }
  globalCart = newCart;
};

export const getNeedsBalanceReload = () =>
  isDemoMode() ? demoStore.getNeedsBalanceReload() : needsBalanceReload;
export const setNeedsBalanceReload = (val: boolean) => {
  if (isDemoMode()) {
    demoStore.setNeedsBalanceReload(val);
    return;
  }
  needsBalanceReload = val;
};
export const clearCart = () => {
  if (isDemoMode()) {
    demoStore.clearCart();
    return;
  }
  globalCart = {};
  globalMenuCache = {};
};

let globalTimeOffset = 0;
export const setTimeOffset = (offset: number) => { globalTimeOffset = offset; };
export const getInternetDate = () => {
  const d = new Date(Date.now() + globalTimeOffset);
  const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
  return new Date(utc + (330 * 60000)); // Force IST (+05:30)
};


const BASE_URL = Platform.OS === 'web' 
  ? 'https://foodparkcc.fpcc.workers.dev'
  : 'https://vit-proodle.expertsoftsys.com';

const CACHEABLE_ENDPOINTS = [
  '/api/getstudWBalinfo', 
  '/api/GetOrderList', 
  '/api/orderQR',
  '/api/GetStudordItemdet',
];

const CHECKOUT_ENDPOINTS = [
  '/api/GetOrderIdDetails',
  '/api/GetOutletListInsert',
  '/api/OnlineWPayment',
];

const READ_TIMEOUT_MS = 12_000;
const CHECKOUT_TIMEOUT_MS = 60_000;

const isCacheable = (endpoint: string) => {
  return CACHEABLE_ENDPOINTS.some(e => endpoint.includes(e));
};

const isCheckoutEndpoint = (endpoint: string) => {
  return CHECKOUT_ENDPOINTS.some(e => endpoint.includes(e));
};

export interface ReadOptions {
  /**
   * Fail instead of answering with an old cached response when the server cannot be reached.
   * Required wherever the answer decides whether a payment went through.
   */
  networkOnly?: boolean;
}

const request = async (
  endpoint: string,
  data: any = null,
  method = 'POST',
  onCachedData?: (data: any) => void,
  { networkOnly = false }: ReadOptions = {},
) => {
  if (isDemoMode()) {
    throw new Error(`Real network requests are disabled in Demo Mode (${endpoint})`);
  }
  const url = `${BASE_URL}${endpoint}`;
  const options: RequestInit = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/javascript, */*; q=0.01',
    },
  };

  const cacheKey = `cache_${endpoint}_${data ? JSON.stringify(data) : 'none'}`;

  // Instantly return cache if callback provided
  if (onCachedData && isCacheable(endpoint)) {
    AsyncStorage.getItem(cacheKey).then(cached => {
      if (cached) {
        try { onCachedData(JSON.parse(cached)); } catch(e) { onCachedData(cached); }
      }
    }).catch(() => {});
  }

  if (data && method === 'POST') {
    if (typeof data === 'string') {
      options.body = data;
    } else {
      options.body = JSON.stringify(data);
    }
  }

  const controller = new AbortController();
  const timeoutMs = isCheckoutEndpoint(endpoint) ? CHECKOUT_TIMEOUT_MS : READ_TIMEOUT_MS;
  // Also covers reading the body: a reply can stall after its headers arrive
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    options.signal = controller.signal as any;

    const response = await fetch(url, options);
    const text = await response.text();
    
    // Proodle returns HTML strings on 500 Internal Server errors.
    // We MUST throw an error here so the cache fallback is triggered!
    if (!response.ok || text.trim().startsWith('<') || text.trim().startsWith('<!DOCTYPE')) {
      throw new Error(`Server returned invalid response: ${response.status}`);
    }
    
    if (isCacheable(endpoint)) {
      AsyncStorage.setItem(cacheKey, text).catch(() => {});
    }
    
    try {
        return JSON.parse(text);
    } catch (e) {
        return text;
    }
  } catch (error) {
    if (isCacheable(endpoint) && !networkOnly) {
      console.warn(`API Error on ${endpoint}, falling back to cache if available`);
      try {
        const cached = await AsyncStorage.getItem(cacheKey);
        if (cached) {
          try {
            return JSON.parse(cached);
          } catch(e) {
            return cached;
          }
        }
      } catch(e) {}
    }
    
    const errName = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    const errMessage = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
    if (errName === 'AbortError' || errMessage.includes('abort')) {
      throw new Error("Network timeout: The server took too long to respond. Please check your connection.");
    }
    
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
};

const orderItemsCache = createOrderItemsCache(
  {
    getItem: (key) => AsyncStorage.getItem(key),
    setItem: (key, value) => AsyncStorage.setItem(key, value),
  },
  (orderId) => request('/api/GetStudordItemdet', `{MobileNo:'${orderId}'}`, 'POST'),
);

export const api = {
  login: (mobileNo: string, otpNo: string) => request('/api/GetOTPChecking', { MobileNo: mobileNo, OtpNo: otpNo }),
  getQRData: async (orderId: string, onCachedData?: (data: any) => void) => {
    if (isDemoMode()) {
      const raw = demoStore.getQRData(orderId);
      onCachedData?.(raw);
      return raw;
    }
    return request(`/api/orderQR?ordno=${orderId}`, null, 'GET', onCachedData);
  },
  getBalance: async (regNo: string, onCachedData?: (data: any) => void, options?: ReadOptions) => {
    if (isDemoMode()) {
      const data = [{ bal: demoStore.getBalance() }];
      onCachedData?.(data);
      return data;
    }
    return request(`/api/getstudWBalinfo?rno=${regNo}`, null, 'GET', onCachedData, options);
  },
  getMenu: async (sessionNo: string, internalId: string, dateStr: string, forceRefresh: boolean = false) => {
    if (isDemoMode()) {
      return demoStore.getMenu(sessionNo);
    }
    const cacheKey = `menu_${sessionNo}_${dateStr}`;
    if (!forceRefresh && globalMenuCache[cacheKey]) return globalMenuCache[cacheKey];
    
    const res = await request('/api/GetOptionMenuItems', { DocumentNo: '6', SessionNo: sessionNo, mobno: internalId, flg: '2', oid: '2', odt: dateStr });
    if (res && Array.isArray(res) && res.length > 0) {
      globalMenuCache[cacheKey] = res;
    }
    return res;
  },
  getOrderHistory: async (internalId: string, onCachedData?: (data: any) => void, options?: ReadOptions) => {
    if (isDemoMode()) {
      const data = demoStore.getRawOrders();
      onCachedData?.(data);
      return data;
    }
    return request('/api/GetOrderList', `{MobileNo:'${internalId}'}`, 'POST', onCachedData, options);
  },
  getOrderItems: (orderId: string): Promise<any> => {
    if (isDemoMode()) {
      return Promise.resolve(demoStore.getOrderItems(orderId));
    }
    return orderItemsCache.get(orderId);
  },
  getOrderDetails: async (mobileNo: string, tableNo: string = '1') => {
    if (isDemoMode()) {
      return demoStore.allocateOrderDetails();
    }
    return request('/api/GetOrderIdDetails', { MobileNo: mobileNo, TableNo: tableNo });
  },
  placeOrder: async (payload: any) => {
    if (isDemoMode()) {
      return demoStore.placeOrder(payload);
    }
    return request('/api/GetOutletListInsert', payload);
  },
  payOrder: async (payload: any) => {
    if (isDemoMode()) {
      return demoStore.payOrder(payload);
    }
    return request('/api/OnlineWPayment', payload);
  },
};

/**
 * Returns a true UTC-epoch Date incorporating FoodParkCC's internet time offset.
 * Reverses getInternetDate()'s local-timezone shift so schedule.ts IST math never double-offsets.
 */
export function getSyncedUtcDate(): Date {
  const shifted = getInternetDate();
  const localAdjustMs = (new Date().getTimezoneOffset() + 330) * 60_000;
  return new Date(shifted.getTime() - localAdjustMs);
}

