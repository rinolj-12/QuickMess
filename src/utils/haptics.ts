import { Platform, Vibration } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { playNativeHaptic, type HapticEffectName } from '../../modules/quickmess-native';

export const HAPTICS_ENABLED_KEY = 'quickmess_haptics_enabled_v1';
export const HAPTICS_INTENSITY_KEY = 'quickmess_haptics_intensity_v1';
export const DEFAULT_HAPTICS_INTENSITY = 0.85;

const SCRUB_COOLDOWN_MS = 24;
let hapticsEnabledCache: boolean | null = null;
let hapticsIntensityCache: number = DEFAULT_HAPTICS_INTENSITY;
let lastScrubAtMs = 0;

function clampIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HAPTICS_INTENSITY;
  return Math.max(0.1, Math.min(1.0, Math.round(value * 100) / 100));
}

function parseIntensity(raw: string | null | undefined): number {
  if (raw == null || raw === '') return DEFAULT_HAPTICS_INTENSITY;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampIntensity(parsed) : DEFAULT_HAPTICS_INTENSITY;
}

export async function getHapticsEnabledPref(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(HAPTICS_ENABLED_KEY);
    const enabled = raw !== 'false'; // Default: true
    hapticsEnabledCache = enabled;
    return enabled;
  } catch {
    return true;
  }
}

export async function setHapticsEnabledPref(enabled: boolean): Promise<void> {
  hapticsEnabledCache = enabled;
  try {
    await AsyncStorage.setItem(HAPTICS_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Non-fatal
  }
}

export async function getHapticsIntensityPref(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(HAPTICS_INTENSITY_KEY);
    const intensity = parseIntensity(raw);
    hapticsIntensityCache = intensity;
    return intensity;
  } catch {
    return hapticsIntensityCache;
  }
}

/** Update in-memory intensity immediately (zero AsyncStorage churn during slider drag). */
export function setHapticsIntensityMemory(value: number): number {
  const clamped = clampIntensity(value);
  hapticsIntensityCache = clamped;
  return clamped;
}

export async function setHapticsIntensityPref(value: number): Promise<void> {
  const clamped = setHapticsIntensityMemory(value);
  try {
    await AsyncStorage.setItem(HAPTICS_INTENSITY_KEY, String(clamped));
  } catch {
    // Non-fatal
  }
}

/** Pre-warm both haptics prefs in a single AsyncStorage.multiGet during app startup. */
export async function prewarmHapticsPref(): Promise<{ enabled: boolean; intensity: number }> {
  try {
    const pairs = await AsyncStorage.multiGet([HAPTICS_ENABLED_KEY, HAPTICS_INTENSITY_KEY]);
    const enabledRaw = pairs[0]?.[1];
    const intensityRaw = pairs[1]?.[1];
    const enabled = enabledRaw !== 'false';
    const intensity = parseIntensity(intensityRaw);
    hapticsEnabledCache = enabled;
    hapticsIntensityCache = intensity;
    return { enabled, intensity };
  } catch {
    hapticsEnabledCache = hapticsEnabledCache ?? true;
    return { enabled: hapticsEnabledCache, intensity: hapticsIntensityCache };
  }
}

const FALLBACK_PATTERNS: Record<HapticEffectName, number | number[]> = {
  tick: 10,
  tap: 10,
  toggleOn: 14,
  detent: [0, 10, 12, 8],
  heavy: 22,
  reject: [0, 16, 45, 16],
  success: [0, 14, 48, 22],
  softFall: 14,
  deep: 28,
};

function dispatchEffect(effect: HapticEffectName): void {
  if (Platform.OS === 'web') return;
  try {
    if (Platform.OS === 'android' && playNativeHaptic(effect, hapticsIntensityCache)) {
      return;
    }
    Vibration.vibrate(FALLBACK_PATTERNS[effect]);
  } catch {
    // Safe no-op if device lacks vibrator or permission
  }
}

function trigger(effect: HapticEffectName): void {
  if (Platform.OS === 'web') return;
  if (hapticsEnabledCache !== null) {
    if (!hapticsEnabledCache) return;
    dispatchEffect(effect);
    return;
  }
  void prewarmHapticsPref().then(({ enabled }) => {
    if (!enabled) return;
    dispatchEffect(effect);
  });
}

// ── Semantic haptic primitives ──────────────────────────────────────────────

/** Subtle micro-tick (`LOW_TICK` 0.75) for switches OFF, decrements, light chrome. */
export function hapticTick(): void {
  trigger('tick');
}

/** Crisp tap (`TICK` 0.85) for standard buttons, rows, navigation, chips. */
export function hapticTap(): void {
  trigger('tap');
}

/** Firm click (`CLICK` 0.95) for switches ON, add/increment, confirmations. */
export function hapticToggleOn(): void {
  trigger('toggleOn');
}

/** Double micro-detent (`LOW_TICK` -> 12ms -> `TICK`) for drag/pull thresholds. */
export function hapticDetent(): void {
  trigger('detent');
}

/** Weighted impact (`CLICK` + `THUD`) for swipe-delete, clear, refresh release, danger actions. */
export function hapticHeavy(): void {
  trigger('heavy');
}

/** Double-knock warning (`CLICK` -> 45ms -> `CLICK`) for blocked dismiss, warnings, duplicate orders. */
export function hapticReject(): void {
  trigger('reject');
}

/** Celebratory triple-beat (`TICK` -> 60ms -> `CLICK` -> 25ms -> `THUD`) for confirmed orders. */
export function hapticSuccess(): void {
  trigger('success');
}

/** Gentle downward release (`QUICK_FALL` 0.85) for closing sheets or resetting toggles. */
export function hapticSoftFall(): void {
  trigger('softFall');
}

/** Deep low-frequency resonance (`THUD` 0.95) for expanding search & major drawer/overlay reveals. */
export function hapticDeep(): void {
  trigger('deep');
}

/** Cooldown-guarded `LOW_TICK` (24ms min interval) for high-frequency scrubs & donut spins. */
export function hapticScrubTick(): void {
  const now = Date.now();
  if (now - lastScrubAtMs < SCRUB_COOLDOWN_MS) return;
  lastScrubAtMs = now;
  trigger('tick');
}

// ── Legacy aliases (preserve existing call sites) ───────────────────────────

/** @deprecated Use `hapticTick` */
export function hapticLight(): void {
  hapticTick();
}

/** @deprecated Use `hapticToggleOn` */
export function hapticConfirm(): void {
  hapticToggleOn();
}

/** @deprecated Use `hapticHeavy` */
export function hapticMedium(): void {
  hapticHeavy();
}
