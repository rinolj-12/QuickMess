import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stack, useRouter, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ThemeProvider, useAppTheme } from '../utils/ThemeContext';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ThemedDialogProvider } from '../components/ThemedDialogProvider';
import { ScalePressable } from '../components/ScalePressable';
import { hapticTap, prewarmHapticsPref } from '../utils/haptics';
import { loadSessionAsync, getSession } from '../utils/api';
import { installGlobalCrashHandler } from '../utils/diagnostics';

installGlobalCrashHandler();

if (Platform.OS !== 'web') {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
}

function InnerLayout() {
  const { isDark, colors } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const backLockRef = useRef(0);

  // Global Authentication Guard
  useEffect(() => {
    const session = getSession();
    // If the user has no internalId, they are not logged in.
    // Redirect them to the login screen (root path) if they try to access any other page.
    if (!session.internalId && pathname !== '/') {
      router.replace('/');
    }
  }, [pathname]);

  // Custom scrollbar for Web
  useEffect(() => {
    if (Platform.OS === 'web') {
      const style = document.createElement('style');
      style.innerHTML = `
        ::-webkit-scrollbar { width: 8px; }
        ::-webkit-scrollbar-track { background: ${isDark ? '#0F172A' : '#F1F5F9'}; }
        ::-webkit-scrollbar-thumb { background: ${isDark ? '#334155' : '#CBD5E1'}; border-radius: 4px; }
        ::-webkit-scrollbar-thumb:hover { background: ${isDark ? '#475569' : '#94A3B8'}; }
      `;
      document.head.appendChild(style);
      return () => { document.head.removeChild(style); };
    }
  }, [isDark]);


  useEffect(() => {
    if (Platform.OS === 'web') {
      // Register Service Worker for PWA installability
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(err => console.log('SW registration failed:', err));
      }

      // Actively prevent Chrome/Android from showing the native PWA install mini-infobar
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
      });
    }
  }, []);

  const screenOptions = useMemo(
    () => ({
      headerStyle: {
        backgroundColor: colors.surface,
      },
      headerTintColor: colors.text,
      headerTitleStyle: {
        fontWeight: 'bold' as const,
      },
      contentStyle: {
        backgroundColor: colors.bg,
      },
      animation: 'slide_from_right' as const,
      headerLeft: (props: { canGoBack?: boolean }) =>
        props.canGoBack ? (
          <ScalePressable
            haptic="none"
            onPress={() => {
              const now = Date.now();
              if (now - backLockRef.current < 350) return;
              backLockRef.current = now;
              hapticTap();
              router.back();
            }}
            style={{ padding: 8, marginLeft: Platform.OS === 'web' ? 0 : -8, marginRight: 16 }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke={colors.text}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <Path d="M19 12H5M12 19l-7-7 7-7" />
            </Svg>
          </ScalePressable>
        ) : null,
    }),
    [colors.bg, colors.surface, colors.text, router],
  );

  useEffect(() => {
    if (Platform.OS === 'android') {
      void SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});
    }
  }, [colors.bg]);

  return (
    <>

      <StatusBar style={isDark ? "light" : "dark"} />
      <Stack screenOptions={screenOptions}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="home" options={{ headerShown: false }} />
        <Stack.Screen name="cart" options={{ title: 'Your Cart', presentation: 'modal' }} />
        <Stack.Screen name="history" options={{ title: 'Orders' }} />
        <Stack.Screen name="insights" options={{ title: 'Spend Insights' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>

    </>
  );
}

export default function RootLayout() {
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [themeLoaded, setThemeLoaded] = useState(false);
  const splashHiddenRef = useRef(false);

  useEffect(() => {
    void prewarmHapticsPref();
    loadSessionAsync().finally(() => {
      setSessionLoaded(true);
    });
  }, []);

  const handleThemeReady = useCallback(() => {
    setThemeLoaded(true);
  }, []);

  const hideSplash = useCallback(() => {
    if (splashHiddenRef.current) return;
    splashHiddenRef.current = true;
    if (Platform.OS !== 'web') {
      void SplashScreen.hideAsync().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (sessionLoaded && themeLoaded) {
      hideSplash();
    }
  }, [sessionLoaded, themeLoaded, hideSplash]);

  useEffect(() => {
    const fallbackTimer = setTimeout(hideSplash, 2500);
    return () => clearTimeout(fallbackTimer);
  }, [hideSplash]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <ThemeProvider onReady={handleThemeReady}>
            {sessionLoaded ? (
              <ThemedDialogProvider>
                <InnerLayout />
              </ThemedDialogProvider>
            ) : null}
          </ThemeProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
