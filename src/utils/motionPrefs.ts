import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const REDUCE_MOTION_STORAGE_KEY = 'quickmess_reduce_motion_v1';

// null = follow system AccessibilityInfo setting
type MotionPrefValue = boolean | null;

let userPrefCache: MotionPrefValue = null;
let loadedFromStorage = false;
let systemReduceMotion = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

export async function loadReduceMotionPref(): Promise<MotionPrefValue> {
  try {
    const raw = await AsyncStorage.getItem(REDUCE_MOTION_STORAGE_KEY);
    if (raw === 'true') userPrefCache = true;
    else if (raw === 'false') userPrefCache = false;
    else userPrefCache = null;
  } catch {
    userPrefCache = null;
  } finally {
    loadedFromStorage = true;
    notify();
  }
  return userPrefCache;
}

export async function setReduceMotionPref(enabled: boolean): Promise<void> {
  userPrefCache = enabled;
  loadedFromStorage = true;
  notify();
  try {
    await AsyncStorage.setItem(REDUCE_MOTION_STORAGE_KEY, String(enabled));
  } catch {
    // Non-fatal
  }
}

export function getEffectiveReduceMotion(): boolean {
  return userPrefCache !== null ? userPrefCache : systemReduceMotion;
}

export function subscribeReduceMotion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let systemListenerAttached = false;
function ensureSystemListener(): void {
  if (systemListenerAttached) return;
  systemListenerAttached = true;

  void AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => {
      systemReduceMotion = Boolean(enabled);
      notify();
    })
    .catch(() => {});

  try {
    AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      systemReduceMotion = Boolean(enabled);
      notify();
    });
  } catch {
    // Older platforms may not emit this event
  }

  if (!loadedFromStorage) {
    void loadReduceMotionPref();
  }
}

/**
 * Reactive hook returning true when the user enabled Reduce Motion in Settings
 * OR when the device's OS Accessibility Reduce Motion setting is active.
 */
export function useReduceMotion(): boolean {
  ensureSystemListener();
  return useSyncExternalStore(
    subscribeReduceMotion,
    getEffectiveReduceMotion,
    getEffectiveReduceMotion,
  );
}

/**
 * Convenience hook for the Settings screen switch state.
 */
export function useReduceMotionControl(): [boolean, (next: boolean) => Promise<void>] {
  const effective = useReduceMotion();
  const [val, setVal] = useState(effective);

  useEffect(() => {
    setVal(effective);
  }, [effective]);

  const update = async (next: boolean) => {
    setVal(next);
    await setReduceMotionPref(next);
  };

  return [val, update];
}
