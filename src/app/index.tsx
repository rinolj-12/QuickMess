import { useState, useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, setSession, getSession } from '../utils/api';
import { canSwitchAccount, finalizeAddedAccountSwitch } from '../utils/accountSwitch';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { QuickMessLogo } from '../components/QuickMessLogo';
import { ScalePressable } from '../components/ScalePressable';
import { useThemedDialog } from '../components/ThemedDialogProvider';
import { hapticTap } from '../utils/haptics';

const KB_TIMING = {
  duration: 240,
  easing: Easing.out(Easing.cubic),
};

export default function LoginScreen() {
  const { isDark, amoledDark, setAmoledDark, colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isDark, colors), [isDark, colors]);
  const router = useRouter();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const isAddAccountMode = mode === 'addAccount';
  const { showDialog } = useThemedDialog();
  const { height: windowHeight } = useWindowDimensions();

  const [mobileNo, setMobileNo] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [focusedField, setFocusedField] = useState<'id' | 'pin' | null>(null);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // 0 = keyboard closed (hero layout), 1 = keyboard open (compact centered layout)
  const kbProgress = useSharedValue(0);
  // Smooth UI-thread vertical shift for Android edge-to-edge (no adjustResize)
  const keyboardShift = useSharedValue(0);
  // Measured card height to guarantee Forgot Password? always clears the keyboard
  const cardHeightRef = useSharedValue(340);

  useEffect(() => {
    if (isAddAccountMode) return;
    const session = getSession();
    if (session && session.internalId && session.pin) {
      router.replace('/home');
    }
  }, [isAddAccountMode, router]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setIsKeyboardOpen(true);
      kbProgress.value = withTiming(1, KB_TIMING);

      if (Platform.OS === 'android') {
        const kbHeight = e?.endCoordinates?.height ?? 0;
        const safeTop = insets.top + 16;
        // Center the compact header + card inside the visible viewport above the keyboard
        const baseShift = Math.max(0, (kbHeight - insets.top) / 2);
        // Ensure card bottom + 20px breathing room clears the keyboard, while keeping header below status bar
        const compactContentHeight = 52 + 16 + cardHeightRef.value;
        const visibleHeight = Math.max(0, windowHeight - kbHeight - safeTop);
        const minTopOverflow = Math.max(0, (windowHeight - safeTop - compactContentHeight) / 2 - (visibleHeight - compactContentHeight) / 2);
        const maxSafeShift = Math.max(0, (windowHeight - safeTop - compactContentHeight) / 2);
        const targetShift = Math.min(maxSafeShift, Math.max(baseShift, minTopOverflow + 20));
        keyboardShift.value = withTiming(-targetShift, KB_TIMING);
      }
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setIsKeyboardOpen(false);
      kbProgress.value = withTiming(0, KB_TIMING);
      if (Platform.OS === 'android') {
        keyboardShift.value = withTiming(0, KB_TIMING);
      }
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [kbProgress, keyboardShift, cardHeightRef, insets.top, windowHeight]);

  const amoledPillAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(kbProgress.value, [0, 0.55], [1, 0], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(kbProgress.value, [0, 1], [0, -8]) },
      { scale: interpolate(kbProgress.value, [0, 1], [1, 0.92]) },
    ],
  }));

  const heroHeaderAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(kbProgress.value, [0, 0.6], [1, 0], Extrapolation.CLAMP),
    maxHeight: interpolate(kbProgress.value, [0, 1], [176, 0], Extrapolation.CLAMP),
    marginBottom: interpolate(kbProgress.value, [0, 1], [26, 0], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(kbProgress.value, [0, 1], [0, -14]) },
      { scale: interpolate(kbProgress.value, [0, 1], [1, 0.86]) },
    ],
  }));

  const compactHeaderAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(kbProgress.value, [0.35, 1], [0, 1], Extrapolation.CLAMP),
    maxHeight: interpolate(kbProgress.value, [0, 1], [0, 52], Extrapolation.CLAMP),
    marginBottom: interpolate(kbProgress.value, [0, 1], [0, 16], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(kbProgress.value, [0, 1], [10, 0]) }],
  }));

  const cardAnimStyle = useAnimatedStyle(() => ({
    paddingTop: interpolate(kbProgress.value, [0, 1], [22, 18]),
    paddingBottom: interpolate(kbProgress.value, [0, 1], [16, 13]),
  }));

  const centerStageAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboardShift.value }],
  }));

  const footerAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(kbProgress.value, [0, 0.5], [1, 0], Extrapolation.CLAMP),
    maxHeight: interpolate(kbProgress.value, [0, 1], [116, 0], Extrapolation.CLAMP),
    paddingTop: interpolate(kbProgress.value, [0, 1], [12, 0]),
    transform: [{ translateY: interpolate(kbProgress.value, [0, 1], [0, 14]) }],
  }));

  const submitLoginRequest = async () => {
    Keyboard.dismiss();
    setLoading(true);
    setError('');

    try {
      // The API uses "MobileNo" which actually is the registration/application number in the backend
      const response = await api.login(mobileNo, pin);

      let internalId = '';
      let logId = '';

      if (Array.isArray(response) && response.length > 0) {
        const data = response[0];
        logId = data.logid || '1';
        if (data.OtpSts && (data.OtpSts.includes('Success') || data.OtpSts.includes('duplicate'))) {
          const parts = data.OtpSts.split('|');
          if (parts.length > 6) {
            internalId = parts[6];
            const name = parts[5];
            await setSession(mobileNo, internalId, logId, name, pin);
            if (isAddAccountMode) {
              await finalizeAddedAccountSwitch();
            }
          }
        }
      }

      if (!internalId) {
        setError('Login Failed');
        setLoading(false);
        return;
      }

      router.replace('/home');
    } catch {
      setError('Login Failed');
      setLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!mobileNo || !pin) {
      setError('Login Failed');
      return;
    }

    if (isAddAccountMode) {
      const safety = canSwitchAccount();
      if (!safety.ok) {
        showDialog({
          title: 'Cannot Add Account Right Now',
          message: 'Finish your active checkout before adding another account.',
          tone: 'warning',
        });
        return;
      }
    }

    await submitLoginRequest();
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[
        styles.container,
        {
          paddingTop: insets.top + 16,
          paddingBottom: Math.max(insets.bottom, 16),
        },
      ]}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <View style={styles.screenInner}>
          {/* Top-Left Back Button in Add Account Mode */}
          {isAddAccountMode ? (
            <View style={styles.backBtnWrap}>
              <ScalePressable
                haptic="none"
                style={styles.backBtn}
                onPress={() => {
                  hapticTap();
                  if (router.canGoBack()) {
                    router.back();
                  } else {
                    router.replace('/home');
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel adding account"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="arrow-back" size={20} color={colors.text} />
              </ScalePressable>
            </View>
          ) : null}

          {/* Subtle Top-Right AMOLED Pill (Dark Mode Only, smoothly fades out when keyboard opens) */}
          {isDark ? (
            <Animated.View
              style={[styles.amoledPillWrap, amoledPillAnimStyle]}
              pointerEvents={isKeyboardOpen ? 'none' : 'auto'}
            >
              <ScalePressable
                style={[
                  styles.amoledPill,
                  amoledDark ? styles.amoledPillOn : styles.amoledPillOff,
                ]}
                onPress={() => setAmoledDark(!amoledDark)}
                haptic="light"
                accessibilityRole="switch"
                accessibilityState={{ checked: amoledDark }}
                accessibilityLabel="Toggle AMOLED Pure Black"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <View
                  style={[
                    styles.amoledDot,
                    { backgroundColor: amoledDark ? colors.accent : colors.textMuted },
                  ]}
                />
                <Text
                  style={[
                    styles.amoledPillText,
                    { color: amoledDark ? colors.text : colors.textSecondary },
                  ]}
                >
                  AMOLED
                </Text>
              </ScalePressable>
            </Animated.View>
          ) : null}

          {/* Vertically centered stage inside the visible viewport above the keyboard */}
          <Animated.View style={[styles.centerStage, centerStageAnimStyle]}>
            {/* Full Centered Hero Header (fades & collapses smoothly when keyboard opens) */}
            <Animated.View
              style={[styles.brandHeaderHero, heroHeaderAnimStyle]}
              pointerEvents={isKeyboardOpen ? 'none' : 'auto'}
            >
              <QuickMessLogo size={72} showGlow />
              <Text style={styles.brandTitle}>QuickMess</Text>
              <Text style={styles.brandSubtitle}>FoodPark · VIT Chennai</Text>
            </Animated.View>

            {/* Compact Horizontal Header (fades & glides in smoothly when keyboard opens) */}
            <Animated.View
              style={[styles.brandHeaderCompact, compactHeaderAnimStyle]}
              pointerEvents="none"
            >
              <QuickMessLogo size={36} showGlow={false} />
              <Text style={styles.brandTitleCompact}>QuickMess</Text>
            </Animated.View>

            {/* Centered Elevated Form Card */}
            <Animated.View
              style={[styles.card, cardAnimStyle]}
              onLayout={(e) => {
                cardHeightRef.value = e.nativeEvent.layout.height;
              }}
            >
              <Text style={styles.cardTitle}>{isAddAccountMode ? 'Add Account' : 'Welcome Back'}</Text>
              {isAddAccountMode ? (
                <Text style={styles.cardSubtitle}>Sign in with another QuickMess account</Text>
              ) : null}

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Login ID</Text>
                <View
                  style={[
                    styles.inputShell,
                    focusedField === 'id' && styles.inputShellFocused,
                  ]}
                >
                  <TextInput
                    style={styles.input}
                    placeholder="Application No."
                    placeholderTextColor={colors.textMuted}
                    keyboardType="phone-pad"
                    value={mobileNo}
                    onChangeText={setMobileNo}
                    onFocus={() => setFocusedField('id')}
                    onBlur={() => setFocusedField((prev) => (prev === 'id' ? null : prev))}
                    maxLength={15}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="username"
                    textContentType="username"
                    importantForAutofill="yes"
                    returnKeyType="next"
                  />
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>PIN</Text>
                <View
                  style={[
                    styles.inputShell,
                    focusedField === 'pin' && styles.inputShellFocused,
                  ]}
                >
                  <TextInput
                    style={[styles.input, styles.inputWithIcon]}
                    placeholder="4–6 digit PIN"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry={!showPin}
                    value={pin}
                    onChangeText={setPin}
                    onFocus={() => setFocusedField('pin')}
                    onBlur={() => setFocusedField((prev) => (prev === 'pin' ? null : prev))}
                    maxLength={6}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="password"
                    textContentType="password"
                    importantForAutofill="yes"
                    returnKeyType="done"
                    onSubmitEditing={() => void handleLogin()}
                  />
                  <ScalePressable
                    style={styles.eyeBtn}
                    onPress={() => setShowPin((prev) => !prev)}
                    haptic="light"
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel={showPin ? 'Hide PIN' : 'Show PIN'}
                  >
                    <Ionicons
                      name={showPin ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color={colors.textSecondary}
                    />
                  </ScalePressable>
                </View>
              </View>

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              <ScalePressable
                style={styles.signInBtn}
                onPress={() => void handleLogin()}
                disabled={loading}
                haptic="light"
                accessibilityRole="button"
                accessibilityLabel="Sign In"
              >
                {loading ? (
                  <ActivityIndicator color={colors.onAccent} />
                ) : (
                  <Text style={styles.signInBtnText}>Sign In</Text>
                )}
              </ScalePressable>

              <ScalePressable
                style={styles.forgotBtn}
                onPress={() => Linking.openURL('https://vit-proodle.expertsoftsys.com/home/Index')}
                haptic="light"
                accessibilityRole="link"
              >
                <Text style={styles.forgotText}>Forgot Password?</Text>
              </ScalePressable>
            </Animated.View>
          </Animated.View>

          {/* Clean Bottom Footer (fades & collapses smoothly when keyboard opens) */}
          <Animated.View
            style={[styles.footer, footerAnimStyle]}
            pointerEvents={isKeyboardOpen ? 'none' : 'auto'}
          >
            <View style={styles.privacyPill}>
              <Ionicons name="lock-closed-outline" size={13} color={colors.textSecondary} />
              <Text style={styles.privacyPillText}>Stored strictly on this device</Text>
            </View>
            <Text style={styles.attributionText}>
              QuickMess is an unofficial third-party client and is not affiliated with or endorsed by VIT Chennai or Proodle. Based on open-source work by Sarvesh-K-E (FoodParkCC) and thatDelta (Gula).
            </Text>
          </Animated.View>
        </View>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}

const createStyles = (isDark: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    screenInner: {
      flex: 1,
      paddingHorizontal: 22,
      position: 'relative',
    },
    backBtnWrap: {
      position: 'absolute',
      top: 0,
      left: 22,
      zIndex: 10,
    },
    backBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    amoledPillWrap: {
      position: 'absolute',
      top: 0,
      right: 22,
      zIndex: 10,
    },
    amoledPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
    },
    amoledPillOn: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(17, 17, 19, 0.05)',
      borderColor: colors.accentBorder,
    },
    amoledPillOff: {
      backgroundColor: 'transparent',
      borderColor: colors.border,
    },
    amoledDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    amoledPillText: {
      fontSize: 10.5,
      fontWeight: '700',
      letterSpacing: 0.6,
    },
    centerStage: {
      flex: 1,
      justifyContent: 'center',
    },
    brandHeaderHero: {
      alignItems: 'center',
      gap: 6,
      overflow: 'visible',
    },
    brandHeaderCompact: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 11,
      overflow: 'hidden',
    },
    brandTitle: {
      fontSize: 30,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.8,
      marginTop: 12,
    },
    brandTitleCompact: {
      fontSize: 21,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.5,
    },
    brandSubtitle: {
      fontSize: 13.5,
      fontWeight: '500',
      color: colors.textSecondary,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 24,
      paddingHorizontal: 20,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.34 : 0.06,
      shadowRadius: 24,
      elevation: isDark ? 8 : 3,
    },
    cardTitle: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: -0.3,
      marginBottom: 16,
    },
    cardSubtitle: {
      fontSize: 13,
      color: colors.textSecondary,
      marginTop: -12,
      marginBottom: 16,
    },
    inputGroup: {
      marginBottom: 13,
    },
    label: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.textSecondary,
      marginBottom: 6,
      paddingLeft: 2,
    },
    inputShell: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.elevated,
      borderRadius: 15,
      borderWidth: 1.5,
      borderColor: colors.border,
      minHeight: 48,
    },
    inputShellFocused: {
      borderColor: colors.accent,
    },
    input: {
      flex: 1,
      paddingHorizontal: 15,
      paddingVertical: 11,
      color: colors.text,
      fontSize: 15.5,
      fontWeight: '500',
    },
    inputWithIcon: {
      paddingRight: 6,
    },
    eyeBtn: {
      width: 42,
      height: 46,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 2,
    },
    errorText: {
      color: isDark ? '#EF4444' : '#DC2626',
      fontSize: 13,
      fontWeight: '600',
      textAlign: 'center',
      marginBottom: 10,
    },
    signInBtn: {
      height: 50,
      borderRadius: 999,
      backgroundColor: isDark ? '#FFFFFF' : '#000000',
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 5,
    },
    signInBtnText: {
      color: isDark ? '#000000' : '#FFFFFF',
      fontSize: 15.5,
      fontWeight: '700',
      letterSpacing: -0.1,
    },
    forgotBtn: {
      alignSelf: 'center',
      marginTop: 10,
      paddingVertical: 5,
      paddingHorizontal: 10,
    },
    forgotText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
    footer: {
      alignItems: 'center',
      gap: 10,
      overflow: 'hidden',
      paddingBottom: 4,
    },
    privacyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(17, 17, 19, 0.04)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    privacyPillText: {
      fontSize: 11.5,
      fontWeight: '500',
      color: colors.textSecondary,
    },
    attributionText: {
      fontSize: 10.5,
      lineHeight: 15,
      color: colors.textMuted,
      textAlign: 'center',
      paddingHorizontal: 8,
    },
  });
