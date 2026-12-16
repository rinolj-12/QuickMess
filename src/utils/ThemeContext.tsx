import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, PlatformColor, useColorScheme, type ColorValue } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAppIconAccent } from '../../modules/quickmess-native';

export type ThemeMode = 'system' | 'light' | 'dark';

export type AccentMode =
  | 'system'
  | 'orange'
  | 'blue'
  | 'emerald'
  | 'rose'
  | 'violet'
  | 'mono';

export interface AccentPreset {
  id: Exclude<AccentMode, 'system'>;
  label: string;
  swatchHex: string;
  darkHex: string;
  lightHex: string;
  onDarkHex: string;
  onLightHex: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  {
    id: 'orange',
    label: 'Warm Orange',
    swatchHex: '#F97316',
    darkHex: '#F97316',
    lightHex: '#EA580C',
    onDarkHex: '#FFFFFF',
    onLightHex: '#FFFFFF',
  },
  {
    id: 'blue',
    label: 'Cobalt Blue',
    swatchHex: '#3B82F6',
    darkHex: '#3B82F6',
    lightHex: '#2563EB',
    onDarkHex: '#FFFFFF',
    onLightHex: '#FFFFFF',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatchHex: '#10B981',
    darkHex: '#10B981',
    lightHex: '#059669',
    onDarkHex: '#062319',
    onLightHex: '#FFFFFF',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatchHex: '#F43F5E',
    darkHex: '#F43F5E',
    lightHex: '#E11D48',
    onDarkHex: '#FFFFFF',
    onLightHex: '#FFFFFF',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatchHex: '#8B5CF6',
    darkHex: '#8B5CF6',
    lightHex: '#7C3AED',
    onDarkHex: '#FFFFFF',
    onLightHex: '#FFFFFF',
  },
  {
    id: 'mono',
    label: 'Monochrome',
    swatchHex: '#71717A',
    darkHex: '#F5F5F7',
    lightHex: '#18181B',
    onDarkHex: '#121212',
    onLightHex: '#FFFFFF',
  },
];

export const SUPPORTS_MATERIAL_YOU =
  Platform.OS === 'android' && Number(Platform.Version) >= 31;

const THEME_STORAGE_KEY = 'appTheme';
const AMOLED_DARK_STORAGE_KEY = 'appAmoledDark';
const ACCENT_STORAGE_KEY = 'appAccent';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return `rgba(249, 115, 22, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface AppThemeColors {
  bg: string;
  surface: string;
  elevated: string;
  border: string;
  divider: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: ColorValue;
  accentSoft: ColorValue;
  accentBorder: ColorValue;
  onAccent: string;
  accentFallbackHex: string;
  isMaterialYou: boolean;
  scrimHex: string;
  blurOverlayBg: string;
  blurBorder: string;
}

export function resolveThemeColors(
  isDark: boolean,
  isAmoled: boolean,
  accentMode: AccentMode,
): AppThemeColors {
  // Base neutral surfaces (no blue-tinted navy / slate-900)
  const bg = !isDark ? '#F5F5F7' : isAmoled ? '#000000' : '#121212';
  const surface = !isDark ? '#FFFFFF' : isAmoled ? '#101012' : '#1C1C1E';
  const elevated = !isDark ? '#EAEAEF' : isAmoled ? '#1A1A1D' : '#262629';
  const border = !isDark
    ? 'rgba(17, 17, 19, 0.08)'
    : isAmoled
      ? 'rgba(255, 255, 255, 0.09)'
      : 'rgba(255, 255, 255, 0.06)';
  const divider = !isDark
    ? 'rgba(17, 17, 19, 0.07)'
    : isAmoled
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(255, 255, 255, 0.06)';
  const text = !isDark ? '#111113' : '#F5F5F7';
  const textSecondary = !isDark ? '#5C5C63' : '#9A9AA0';
  const textMuted = !isDark ? '#8E8E93' : '#6E6E73';
  const blurOverlayBg = !isDark
    ? 'rgba(255, 255, 255, 0.78)'
    : isAmoled
      ? 'rgba(18, 18, 22, 0.78)'
      : 'rgba(26, 26, 30, 0.72)';
  const blurBorder = !isDark
    ? 'rgba(0, 0, 0, 0.10)'
    : 'rgba(255, 255, 255, 0.18)';

  // Safe Material You PlatformColor tokens on Android 12+ (never concatenate!)
  if (accentMode === 'system' && SUPPORTS_MATERIAL_YOU) {
    return {
      bg,
      surface,
      elevated,
      border,
      divider,
      text,
      textSecondary,
      textMuted,
      accent: PlatformColor(
        isDark ? '@android:color/system_accent1_300' : '@android:color/system_accent1_600',
      ),
      accentSoft: PlatformColor(
        isDark ? '@android:color/system_accent1_900' : '@android:color/system_accent1_100',
      ),
      accentBorder: PlatformColor(
        isDark ? '@android:color/system_accent1_700' : '@android:color/system_accent1_300',
      ),
      onAccent: isDark ? '#0B0B0D' : '#FFFFFF',
      accentFallbackHex: isDark ? '#F97316' : '#EA580C',
      isMaterialYou: true,
      scrimHex: bg,
      blurOverlayBg,
      blurBorder,
    };
  }

  const presetId = accentMode === 'system' ? 'orange' : accentMode;
  const preset = ACCENT_PRESETS.find((p) => p.id === presetId) ?? ACCENT_PRESETS[0];
  const hex = isDark ? preset.darkHex : preset.lightHex;
  const onAccent = isDark ? preset.onDarkHex : preset.onLightHex;

  return {
    bg,
    surface,
    elevated,
    border,
    divider,
    text,
    textSecondary,
    textMuted,
    accent: hex,
    accentSoft: hexToRgba(hex, isDark ? 0.16 : 0.11),
    accentBorder: hexToRgba(hex, isDark ? 0.34 : 0.26),
    onAccent,
    accentFallbackHex: hex,
    isMaterialYou: false,
    scrimHex: bg,
    blurOverlayBg,
    blurBorder,
  };
}

type ThemeContextType = {
  isDark: boolean;
  isAmoled: boolean;
  amoledDark: boolean;
  themeMode: ThemeMode;
  accentMode: AccentMode;
  colors: AppThemeColors;
  setThemeMode: (mode: ThemeMode) => void;
  setAmoledDark: (enabled: boolean) => void;
  setAccentMode: (mode: AccentMode) => void;
  toggleTheme: () => void;
};

const DEFAULT_COLORS = resolveThemeColors(true, true, 'orange');

const ThemeContext = createContext<ThemeContextType>({
  isDark: true,
  isAmoled: true,
  amoledDark: true,
  themeMode: 'system',
  accentMode: 'orange',
  colors: DEFAULT_COLORS,
  setThemeMode: () => {},
  setAmoledDark: () => {},
  setAccentMode: () => {},
  toggleTheme: () => {},
});

export const ThemeProvider = ({
  children,
  onReady,
}: {
  children: React.ReactNode;
  onReady?: () => void;
}) => {
  const systemColorScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [amoledDark, setAmoledDarkState] = useState<boolean>(true);
  const [accentMode, setAccentModeState] = useState<AccentMode>(
    SUPPORTS_MATERIAL_YOU ? 'system' : 'orange',
  );
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const entries = await AsyncStorage.multiGet([
          THEME_STORAGE_KEY,
          AMOLED_DARK_STORAGE_KEY,
          ACCENT_STORAGE_KEY,
        ]);
        const storedTheme = entries[0]?.[1] ?? null;
        const storedAmoled = entries[1]?.[1] ?? null;
        const storedAccent = entries[2]?.[1] ?? null;
        if (!active) return;

        let nextTheme: ThemeMode = 'system';
        let nextAmoled = true;
        let shouldPersistMigration = false;

        if (storedTheme === 'system' || storedTheme === 'light' || storedTheme === 'dark') {
          nextTheme = storedTheme;
        } else if (storedTheme === 'amoled') {
          // Graceful migration from legacy 4th 'amoled' theme mode
          nextTheme = 'dark';
          nextAmoled = true;
          shouldPersistMigration = true;
        }

        if (storedAmoled === 'true' || storedAmoled === 'false') {
          nextAmoled = storedAmoled === 'true';
        } else if (storedTheme === 'dark') {
          // Preserve existing charcoal 'dark' users on first upgrade
          nextAmoled = false;
          shouldPersistMigration = true;
        }

        setThemeModeState(nextTheme);
        setAmoledDarkState(nextAmoled);

        if (shouldPersistMigration) {
          void Promise.all([
            AsyncStorage.setItem(THEME_STORAGE_KEY, nextTheme),
            AsyncStorage.setItem(AMOLED_DARK_STORAGE_KEY, String(nextAmoled)),
          ]).catch(() => {});
        }

        if (
          storedAccent === 'system' ||
          storedAccent === 'orange' ||
          storedAccent === 'blue' ||
          storedAccent === 'emerald' ||
          storedAccent === 'rose' ||
          storedAccent === 'violet' ||
          storedAccent === 'mono'
        ) {
          setAccentModeState(storedAccent);
        }
      } catch (e) {
        console.warn('Failed to load theme preferences', e);
      } finally {
        if (active) setIsLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isLoaded) {
      onReady?.();
    }
  }, [isLoaded, onReady]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, mode).catch((e) => {
      console.warn('Failed to save theme preference', e);
    });
  }, []);

  const setAmoledDark = useCallback((enabled: boolean) => {
    setAmoledDarkState(enabled);
    void AsyncStorage.setItem(AMOLED_DARK_STORAGE_KEY, String(enabled)).catch((e) => {
      console.warn('Failed to save AMOLED preference', e);
    });
  }, []);

  const setAccentMode = useCallback((mode: AccentMode) => {
    setAccentModeState(mode);
    void AsyncStorage.setItem(ACCENT_STORAGE_KEY, mode).catch((e) => {
      console.warn('Failed to save accent preference', e);
    });
    if (Platform.OS === 'android') {
      void setAppIconAccent(mode).catch((e) => {
        console.warn('Failed to switch launcher icon accent', e);
      });
    }
  }, []);

  const isDark =
    themeMode === 'dark'
      ? true
      : themeMode === 'light'
        ? false
        : systemColorScheme === 'dark';
  const isAmoled = isDark && amoledDark;

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = isDark ? 'light' : 'dark';
    setThemeMode(next);
  }, [isDark, setThemeMode]);

  const colors = useMemo(
    () => resolveThemeColors(isDark, isAmoled, accentMode),
    [isDark, isAmoled, accentMode],
  );

  const value = useMemo(
    () => ({
      isDark,
      isAmoled,
      amoledDark,
      themeMode,
      accentMode,
      colors,
      setThemeMode,
      setAmoledDark,
      setAccentMode,
      toggleTheme,
    }),
    [
      isDark,
      isAmoled,
      amoledDark,
      themeMode,
      accentMode,
      colors,
      setThemeMode,
      setAmoledDark,
      setAccentMode,
      toggleTheme,
    ],
  );

  if (!isLoaded) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useAppTheme = () => useContext(ThemeContext);
