import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const REDUCE_MOTION_STORAGE_KEY = 'quickmess_reduce_motion_v1';
export const VISUAL_EFFECTS_STORAGE_KEY = 'quickmess_visual_effects_v1';

export type VisualEffectsMode = 'full' | 'balanced';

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

// ── Visual Effects Tier ('full' | 'balanced') ───────────────────────────────

let visualEffectsCache: VisualEffectsMode = 'full';
let visualEffectsLoaded = false;
const visualEffectsListeners = new Set<() => void>();

function notifyVisualEffects(): void {
  for (const fn of visualEffectsListeners) {
    fn();
  }
}

export async function loadVisualEffectsPref(): Promise<VisualEffectsMode> {
  try {
    const raw = await AsyncStorage.getItem(VISUAL_EFFECTS_STORAGE_KEY);
    visualEffectsCache = raw === 'balanced' ? 'balanced' : 'full';
  } catch {
    visualEffectsCache = 'full';
  } finally {
    visualEffectsLoaded = true;
    notifyVisualEffects();
  }
  return visualEffectsCache;
}

export async function setVisualEffectsPref(mode: VisualEffectsMode): Promise<void> {
  visualEffectsCache = mode;
  visualEffectsLoaded = true;
  notifyVisualEffects();
  try {
    await AsyncStorage.setItem(VISUAL_EFFECTS_STORAGE_KEY, mode);
  } catch {
    // Non-fatal
  }
}

export function getVisualEffectsPref(): VisualEffectsMode {
  return visualEffectsCache;
}

export function subscribeVisualEffects(listener: () => void): () => void {
  visualEffectsListeners.add(listener);
  return () => {
    visualEffectsListeners.delete(listener);
  };
}

function ensureVisualEffectsLoaded(): void {
  if (!visualEffectsLoaded) {
    visualEffectsLoaded = true;
    void loadVisualEffectsPref();
  }
}

/**
 * Reactive hook returning 'full' or 'balanced' for the adaptive visual effects tier.
 */
export function useVisualEffects(): VisualEffectsMode {
  ensureVisualEffectsLoaded();
  return useSyncExternalStore(
    subscribeVisualEffects,
    getVisualEffectsPref,
    getVisualEffectsPref,
  );
}

/**
 * Convenience hook for the Settings screen Visual Effects control.
 */
export function useVisualEffectsControl(): [
  VisualEffectsMode,
  (next: VisualEffectsMode) => Promise<void>,
] {
  const current = useVisualEffects();
  const [val, setVal] = useState<VisualEffectsMode>(current);

  useEffect(() => {
    setVal(current);
  }, [current]);

  const update = async (next: VisualEffectsMode) => {
    setVal(next);
    await setVisualEffectsPref(next);
  };

  return [val, update];
}
