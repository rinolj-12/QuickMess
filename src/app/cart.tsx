import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Brightness from 'expo-brightness';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import {
  api,
  clearCart,
  getBrightnessPref,
  getCart,
  getInternetDate,
  getSession,
  registerSessionResetListener,
  setNeedsBalanceReload,
  updateCart,
} from '../utils/api';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  hapticHeavy,
  hapticSuccess,
  hapticTap,
  hapticTick,
  hapticToggleOn,
} from '../utils/haptics';
import { useWalletStore, walletStore } from '../utils/walletStore';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { useReduceMotion } from '../utils/motionPrefs';
import { QrPassModal } from '../components/QrPassModal';
import { AnimatedModalShell } from '../components/AnimatedModalShell';
import { useThemedDialog } from '../components/ThemedDialogProvider';
import { RollingNumber } from '../components/RollingNumber';
import { ScalePressable } from '../components/ScalePressable';
import { DemoModeBanner } from '../components/DemoModeBanner';
import { isDemoMode, useDemoMode } from '../stores/demoStore';
import { acquireCheckoutLock, releaseCheckoutLock } from '../utils/checkoutLock';
import { createPendingPaymentStore, type PendingPayment } from '../utils/pendingPaymentCore';
import { reconcileUncertainOrder } from '../utils/reconcileOrder';

const AnimatedCircle = Reanimated.createAnimatedComponent(Circle);
const AnimatedPath = Reanimated.createAnimatedComponent(Path);

const TICKET_CORNER_R = 22;
const TICKET_NOTCH_R = 14;

function buildNotchedTicketPath(w: number, h: number, notchY: number): string {
  const s = 0.75;
  const left = s;
  const right = w - s;
  const top = s;
  const bottom = h - s;
  const r = Math.min(TICKET_CORNER_R, w / 4, h / 4);
  const clampedNotchY = Math.max(
    top + r + TICKET_NOTCH_R,
    Math.min(bottom - r - TICKET_NOTCH_R, notchY),
  );
  const nr = TICKET_NOTCH_R;

  return [
    `M ${left + r},${top}`,
    `H ${right - r}`,
    `A ${r},${r} 0 0 1 ${right},${top + r}`,
    `V ${clampedNotchY - nr}`,
    `A ${nr},${nr} 0 0 0 ${right},${clampedNotchY + nr}`,
    `V ${bottom - r}`,
    `A ${r},${r} 0 0 1 ${right - r},${bottom}`,
    `H ${left + r}`,
    `A ${r},${r} 0 0 1 ${left},${bottom - r}`,
    `V ${clampedNotchY + nr}`,
    `A ${nr},${nr} 0 0 0 ${left},${clampedNotchY - nr}`,
    `V ${top + r}`,
    `A ${r},${r} 0 0 1 ${left + r},${top}`,
    'Z',
  ].join(' ');
}

interface CartItemRecord {
  pid: string | number;
  skid?: string | number;
  tb?: string | number;
  ides?: string;
  skudes?: string;
  sname?: string;
  rt: number;
  quantity: number;
  img?: string;
  type?: string;
  ldes?: string;
  stockQty?: number;
  [key: string]: unknown;
}

interface PlacedOrderItem {
  qty: number;
  name: string;
  lineTotal: number;
}

interface PlacedOrderSnapshot {
  orderId: string;
  mealSlot: string;
  timeLabel: string;
  itemSummary: string;
  items: PlacedOrderItem[];
  totalAmount: number;
  remainingBalance: number | null;
}

const DUPLICATE_ORDER_WINDOW_MS = 2 * 60 * 1000;
let lastSuccessfulOrderGuard: { fingerprint: string; placedAtMs: number } | null = null;
registerSessionResetListener(() => {
  lastSuccessfulOrderGuard = null;
});

const pendingPayments = createPendingPaymentStore(AsyncStorage);

/** Asks the server, never the offline cache, whether a payment attempt went through. */
function checkPaymentOutcome(
  session: { regNo: string; internalId: string },
  payment: PendingPayment,
  initialDelayMs?: number,
) {
  return reconcileUncertainOrder({
    orderNo: payment.orderNo,
    expectedAmount: payment.amount,
    balanceBefore: payment.balanceBefore,
    initialDelayMs,
    fetchOrderHistory: () =>
      api.getOrderHistory(session.internalId, undefined, { networkOnly: true }),
    fetchBalance: async () => {
      const balRes = await api.getBalance(session.regNo, undefined, { networkOnly: true });
      if (Array.isArray(balRes) && balRes.length > 0 && balRes[0]?.bal !== undefined) {
        return Number(balRes[0].bal);
      }
      return Number.NaN;
    },
  });
}

function buildCartFingerprint(items: readonly CartItemRecord[]): string {
  return items
    .map((it) => `${String(it.sname ?? '').trim().toLowerCase()}:${String(it.pid)}:${Number(it.quantity) || 0}`)
    .sort()
    .join('|');
}

interface CheckoutSheetState {
  visible: boolean;
  kind: 'verifying' | 'needs_check' | 'retryable_error' | 'error';
  title: string;
  message: string;
  detail?: string;
  primaryLabel: string;
  secondaryLabel?: string;
}

const RING_RADIUS = 34;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;
const CHECK_PATH_LEN = 46;

function formatRupee(raw: unknown): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return `₹${raw ?? 0}`;
  const isNeg = num < 0;
  const abs = Math.abs(num);
  const rounded = Math.round(abs * 100) / 100;
  const formatted = Number.isInteger(rounded)
    ? rounded.toLocaleString('en-IN')
    : rounded.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${isNeg ? '-' : ''}₹${formatted}`;
}

function formatCurrentTimeLabel(d: Date): string {
  const hrs = d.getHours();
  const mins = d.getMinutes().toString().padStart(2, '0');
  const suffix = hrs >= 12 ? 'pm' : 'am';
  const h12 = hrs % 12 === 0 ? 12 : hrs % 12;
  return `${h12}:${mins} ${suffix}`;
}

const SWIPE_DELETE_WIDTH = 78;
const SWIPE_DELETE_THRESHOLD = -135;

interface SwipeableCartRowProps {
  onDelete: () => void;
  isDark: boolean;
  children: React.ReactNode;
}

const SwipeableCartRow = React.memo(function SwipeableCartRow({
  onDelete,
  isDark,
  children,
}: SwipeableCartRowProps) {
  const translateX = useSharedValue(0);
  const rowOpacity = useSharedValue(1);
  const rowScaleY = useSharedValue(1);

  const triggerDelete = useCallback(() => {
    hapticHeavy();
    onDelete();
  }, [onDelete]);

  const animateDelete = useCallback(() => {
    translateX.value = withTiming(-420, { duration: 220 });
    rowOpacity.value = withTiming(0, { duration: 200 });
    rowScaleY.value = withTiming(0.7, { duration: 220 }, (finished) => {
      if (finished) runOnJS(triggerDelete)();
    });
  }, [rowOpacity, rowScaleY, translateX, triggerDelete]);

  const panGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-14, 14])
        .failOffsetY([-10, 10])
        .onUpdate((e) => {
          const next = Math.min(0, e.translationX);
          translateX.value = Math.max(-220, next);
        })
        .onEnd((e) => {
          if (e.translationX <= SWIPE_DELETE_THRESHOLD || e.velocityX < -650) {
            runOnJS(animateDelete)();
          } else if (e.translationX <= -SWIPE_DELETE_WIDTH * 0.5) {
            translateX.value = withSpring(-SWIPE_DELETE_WIDTH, {
              damping: 18,
              stiffness: 260,
            });
          } else {
            translateX.value = withSpring(0, { damping: 18, stiffness: 260 });
          }
        }),
    [animateDelete, translateX],
  );

  const cardAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  const rowAnimStyle = useAnimatedStyle(() => ({
    opacity: rowOpacity.value,
    transform: [{ scaleY: rowScaleY.value }],
  }));
  const trashBgStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(translateX.value) / 48),
  }));

  return (
    <Reanimated.View style={[{ position: 'relative', marginBottom: 10 }, rowAnimStyle]}>
      <Reanimated.View
        style={[
          {
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: SWIPE_DELETE_WIDTH,
            borderRadius: 16,
            backgroundColor: isDark
              ? 'rgba(239, 68, 68, 0.22)'
              : 'rgba(220, 38, 38, 0.14)',
            borderWidth: 1,
            borderColor: isDark
              ? 'rgba(248, 113, 113, 0.36)'
              : 'rgba(220, 38, 38, 0.28)',
            alignItems: 'center',
            justifyContent: 'center',
          },
          trashBgStyle,
        ]}
      >
        <ScalePressable
          onPress={animateDelete}
          style={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' }}
          accessibilityLabel="Remove item from cart"
        >
          <Ionicons name="trash-outline" size={20} color={isDark ? '#F87171' : '#DC2626'} />
        </ScalePressable>
      </Reanimated.View>

      <GestureDetector gesture={panGesture}>
        <Reanimated.View style={cardAnimStyle}>
          {children}
        </Reanimated.View>
      </GestureDetector>
    </Reanimated.View>
  );
});

export default function CartScreen() {
  const { isDark, isAmoled, colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isDark, isAmoled, colors), [isDark, isAmoled, colors]);
  const router = useRouter();
  const sharedWallet = useWalletStore();
  const demoMode = useDemoMode();
  const reduceMotion = useReduceMotion();
  const { showDialog } = useThemedDialog();

  const [cart, setCart] = useState<Record<string, CartItemRecord>>({});
  const [loading, setLoading] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<PlacedOrderSnapshot | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [sheet, setSheet] = useState<CheckoutSheetState>({
    visible: false,
    kind: 'error',
    title: '',
    message: '',
    primaryLabel: 'Got It',
  });

  // Direct QR Pass Modal state after order placement
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [qrUri, setQrUri] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [autoBrightness, setAutoBrightness] = useState(false);
  const originalBrightnessRef = useRef<number | null>(null);

  // Single-attempt / double-tap lock for checkout submission
  const isSubmittingRef = useRef(false);

  // Digital Meal Ticket layout measurement for notched SVG path
  const [ticketSize, setTicketSize] = useState({ w: 0, h: 0 });
  const [ticketTopHeight, setTicketTopHeight] = useState(0);
  const [qrBtnWidth, setQrBtnWidth] = useState(0);
  const [checkCenterY, setCheckCenterY] = useState(0);

  // UI-thread Reanimated Order Confirmed animations
  const ringProgress = useSharedValue(0);
  const checkProgress = useSharedValue(0);
  const checkScale = useSharedValue(0.84);
  const shockBurst = useSharedValue(0);
  const shockWash1 = useSharedValue(0);
  const shockWash2 = useSharedValue(0);
  const stagger1 = useSharedValue(0);
  const stagger2 = useSharedValue(0);
  const stagger3 = useSharedValue(0);
  const stagger4 = useSharedValue(0);
  const liveDotPulse = useSharedValue(0);
  const ctaSheenProgress = useSharedValue(0);
  const qrBtnWidthVal = useSharedValue(0);

  useEffect(() => {
    qrBtnWidthVal.value = qrBtnWidth;
  }, [qrBtnWidth, qrBtnWidthVal]);

  useEffect(() => {
    setCart(getCart());
    if (!demoMode) {
      setPlacedOrder(null);
      setQrUri(null);
      setQrModalVisible(false);
    }
  }, [demoMode]);

  const [isCartFocused, setIsCartFocused] = useState(true);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useFocusEffect(
    useCallback(() => {
      setIsCartFocused(true);
      setCart(getCart());
      const session = getSession();
      if (session.regNo) {
        void walletStore.refresh(session.regNo).catch(() => {});
      }
      void getBrightnessPref().then((pref) => setAutoBrightness(pref));
      return () => {
        setIsCartFocused(false);
      };
    }, []),
  );

  // Handle brightness boost for direct QR pass modal
  useEffect(() => {
    void (async () => {
      if (Platform.OS === 'web' || !autoBrightness) return;
      try {
        if (qrModalVisible) {
          if (Platform.OS === 'ios' && originalBrightnessRef.current === null) {
            originalBrightnessRef.current = await Brightness.getBrightnessAsync();
          }
          await Brightness.setBrightnessAsync(1);
        } else {
          if (Platform.OS === 'android') {
            await Brightness.restoreSystemBrightnessAsync();
          } else if (Platform.OS === 'ios' && originalBrightnessRef.current !== null) {
            await Brightness.setBrightnessAsync(originalBrightnessRef.current);
            originalBrightnessRef.current = null;
          }
        }
      } catch {}
    })();
  }, [qrModalVisible, autoBrightness]);

  useEffect(() => {
    return () => {
      if (Platform.OS === 'android') {
        Brightness.restoreSystemBrightnessAsync().catch(() => {});
      } else if (Platform.OS === 'ios' && originalBrightnessRef.current !== null) {
        Brightness.setBrightnessAsync(originalBrightnessRef.current).catch(() => {});
        originalBrightnessRef.current = null;
      }
    };
  }, []);

  // Trigger UI-thread Reanimated Order Confirmed sequence when order is placed
  useEffect(() => {
    if (!placedOrder) {
      cancelAnimation(ringProgress);
      cancelAnimation(checkProgress);
      cancelAnimation(checkScale);
      cancelAnimation(shockBurst);
      cancelAnimation(shockWash1);
      cancelAnimation(shockWash2);
      cancelAnimation(stagger1);
      cancelAnimation(stagger2);
      cancelAnimation(stagger3);
      cancelAnimation(stagger4);
      cancelAnimation(liveDotPulse);
      cancelAnimation(ctaSheenProgress);
      return;
    }

    if (reduceMotion) {
      ringProgress.value = 1;
      checkProgress.value = 1;
      checkScale.value = 1;
      shockBurst.value = 0;
      shockWash1.value = 0;
      shockWash2.value = 0;
      stagger1.value = 1;
      stagger2.value = 1;
      stagger3.value = 1;
      stagger4.value = 1;
      liveDotPulse.value = 0;
      ctaSheenProgress.value = 0;
      return;
    }

    ringProgress.value = 0;
    checkProgress.value = 0;
    checkScale.value = 0.84;
    shockBurst.value = 0;
    shockWash1.value = 0;
    shockWash2.value = 0;
    stagger1.value = 0;
    stagger2.value = 0;
    stagger3.value = 0;
    stagger4.value = 0;
    liveDotPulse.value = 0;
    ctaSheenProgress.value = 0;

    ringProgress.value = withDelay(
      50,
      withTiming(1, {
        duration: 480,
        easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
      }),
    );
    checkProgress.value = withDelay(
      380,
      withTiming(1, {
        duration: 340,
        easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic),
      }),
    );
    checkScale.value = withDelay(
      380,
      withSpring(1, { damping: 11, stiffness: 220, mass: 0.72 }),
    );
    shockBurst.value = withDelay(
      340,
      withTiming(1, {
        duration: 1450,
        easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
      }),
    );

    const slideCfg = { duration: 420, easing: ReanimatedEasing.out(ReanimatedEasing.cubic) };
    stagger1.value = withDelay(220, withTiming(1, slideCfg));
    stagger2.value = withDelay(320, withTiming(1, slideCfg));
    stagger3.value = withDelay(420, withTiming(1, slideCfg));
    stagger4.value = withDelay(520, withTiming(1, slideCfg));
  }, [
    checkProgress,
    checkScale,
    ctaSheenProgress,
    liveDotPulse,
    placedOrder,
    reduceMotion,
    ringProgress,
    shockBurst,
    shockWash1,
    shockWash2,
    stagger1,
    stagger2,
    stagger3,
    stagger4,
  ]);

  useEffect(() => {
    if (!placedOrder || reduceMotion || !isCartFocused || !isAppActive) {
      cancelAnimation(shockWash1);
      cancelAnimation(shockWash2);
      cancelAnimation(liveDotPulse);
      cancelAnimation(ctaSheenProgress);
      shockWash1.value = 0;
      shockWash2.value = 0;
      liveDotPulse.value = 0;
      ctaSheenProgress.value = 0;
      return;
    }

    shockWash1.value = withDelay(
      950,
      withRepeat(
        withSequence(
          withTiming(0, { duration: 0 }),
          withTiming(1, {
            duration: 5600,
            easing: ReanimatedEasing.bezier(0.22, 1, 0.36, 1),
          }),
        ),
        -1,
        false,
      ),
    );
    shockWash2.value = withDelay(
      3750,
      withRepeat(
        withSequence(
          withTiming(0, { duration: 0 }),
          withTiming(1, {
            duration: 5600,
            easing: ReanimatedEasing.bezier(0.22, 1, 0.36, 1),
          }),
        ),
        -1,
        false,
      ),
    );
    liveDotPulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 900, easing: ReanimatedEasing.inOut(ReanimatedEasing.ease) }),
        withTiming(0, { duration: 900, easing: ReanimatedEasing.inOut(ReanimatedEasing.ease) }),
      ),
      -1,
      false,
    );
    ctaSheenProgress.value = withDelay(
      900,
      withRepeat(
        withSequence(
          withTiming(0, { duration: 0 }),
          withTiming(1, { duration: 1150, easing: ReanimatedEasing.inOut(ReanimatedEasing.cubic) }),
          withDelay(2250, withTiming(0, { duration: 0 })),
        ),
        -1,
        false,
      ),
    );

    return () => {
      cancelAnimation(shockWash1);
      cancelAnimation(shockWash2);
      cancelAnimation(liveDotPulse);
      cancelAnimation(ctaSheenProgress);
    };
  }, [
    ctaSheenProgress,
    isAppActive,
    isCartFocused,
    liveDotPulse,
    placedOrder,
    reduceMotion,
    shockWash1,
    shockWash2,
  ]);

  const ringAnimProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRC * (1 - ringProgress.value),
  }));

  const checkAnimProps = useAnimatedProps(() => ({
    strokeDashoffset: CHECK_PATH_LEN * (1 - checkProgress.value),
  }));

  const tickGroupStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
  }));

  const shockBurstStyle = useAnimatedStyle(() => ({
    opacity: interpolate(shockBurst.value, [0, 0.16, 1], [0, 0.95, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(shockBurst.value, [0, 1], [0.2, 3.3], Extrapolation.CLAMP) }],
  }));

  const shockWash1Style = useAnimatedStyle(() => ({
    opacity: interpolate(shockWash1.value, [0, 0.18, 0.65, 1], [0, 0.55, 0.28, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(shockWash1.value, [0, 1], [0.22, 3.3], Extrapolation.CLAMP) }],
  }));

  const shockWash2Style = useAnimatedStyle(() => ({
    opacity: interpolate(shockWash2.value, [0, 0.18, 0.65, 1], [0, 0.55, 0.28, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(shockWash2.value, [0, 1], [0.22, 3.3], Extrapolation.CLAMP) }],
  }));

  const stagger1Style = useAnimatedStyle(() => ({
    opacity: stagger1.value,
    transform: [{ translateY: (1 - stagger1.value) * 15 }],
  }));

  const stagger2Style = useAnimatedStyle(() => ({
    opacity: stagger2.value,
    transform: [{ translateY: (1 - stagger2.value) * 15 }],
  }));

  const stagger3Style = useAnimatedStyle(() => ({
    opacity: stagger3.value,
    transform: [{ translateY: (1 - stagger3.value) * 16 }],
  }));

  const stagger4Style = useAnimatedStyle(() => ({
    opacity: stagger4.value,
    transform: [{ translateY: (1 - stagger4.value) * 16 }],
  }));

  const liveDotRingStyle = useAnimatedStyle(() => ({
    opacity: interpolate(liveDotPulse.value, [0, 1], [0.65, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(liveDotPulse.value, [0, 1], [1, 1.9], Extrapolation.CLAMP) }],
  }));

  const ctaSheenStyle = useAnimatedStyle(() => {
    const w = qrBtnWidthVal.value;
    if (w <= 0 || reduceMotion) {
      return { opacity: 0, transform: [{ translateX: -120 }] };
    }
    const tx = -120 + ctaSheenProgress.value * (w + 240);
    const op = interpolate(
      ctaSheenProgress.value,
      [0, 0.12, 0.88, 1],
      [0, 1, 1, 0],
      Extrapolation.CLAMP,
    );
    return {
      opacity: op,
      transform: [{ translateX: tx }],
    };
  });

  const cartItems = useMemo(() => Object.values(cart), [cart]);
  const cartTotalItems = useMemo(
    () => cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
    [cartItems],
  );
  const cartTotalPrice = useMemo(
    () => cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.rt) || 0), 0),
    [cartItems],
  );

  const walletBalance = sharedWallet.balance;
  const hasBalance = walletBalance !== null && Number.isFinite(walletBalance);
  const remainingBalance = hasBalance ? walletBalance - cartTotalPrice : null;
  const isInsufficient = remainingBalance !== null && remainingBalance < 0;

  const openErrorSheet = useCallback(
    (opts: Omit<CheckoutSheetState, 'visible'>) => {
      setSheet({ ...opts, visible: true });
    },
    [],
  );

  const closeSheet = useCallback(() => {
    setSheet((prev) => ({ ...prev, visible: false }));
  }, []);

  const addToCart = useCallback(
    (item: CartItemRecord) => {
      hapticToggleOn();
      const newCart = { ...cart };
      const current = newCart[item.pid] || { ...item, quantity: 0 };

      if (item.stockQty !== undefined && item.stockQty < 999 && current.quantity >= item.stockQty) {
        openErrorSheet({
          kind: 'error',
          title: 'Stock Limit Reached',
          message: `You can only add up to ${item.stockQty} of ${toDisplayTitleCase(item.ides)} for this slot.`,
          primaryLabel: 'Got It',
        });
        return;
      }

      newCart[item.pid] = { ...current, quantity: current.quantity + 1 };
      setCart(newCart);
      updateCart(newCart);
    },
    [cart, openErrorSheet],
  );

  const removeFromCart = useCallback(
    (item: CartItemRecord) => {
      hapticTick();
      const newCart = { ...cart };
      const current = newCart[item.pid];
      if (!current || current.quantity === 0) return;

      if (current.quantity === 1) {
        delete newCart[item.pid];
      } else {
        newCart[item.pid] = { ...current, quantity: current.quantity - 1 };
      }

      setCart(newCart);
      updateCart(newCart);
    },
    [cart],
  );

  const openPlacedOrderQr = useCallback(async () => {
    if (!placedOrder?.orderId) return;
    hapticTap();
    setQrModalVisible(true);
    if (qrUri) return;
    setQrLoading(true);
    try {
      const handleData = (rawB64: any) => {
        if (rawB64) {
          const cleanB64 = String(rawB64).replace(/^"|"$/g, '').trim();
          setQrUri(`data:image/png;base64,${cleanB64}`);
          setQrLoading(false);
        }
      };
      const raw = await api.getQRData(placedOrder.orderId, handleData);
      if (raw) handleData(raw);
      else setQrLoading(false);
    } catch {
      setQrLoading(false);
    }
  }, [placedOrder, qrUri]);

  const handleCheckout = async () => {
    if (isSubmittingRef.current || loading) return;
    isSubmittingRef.current = true;

    const session = getSession();
    if (!session.pin) {
      isSubmittingRef.current = false;
      setShowConfirm(false);
      openErrorSheet({
        kind: 'error',
        title: 'PIN Missing',
        message: 'Your session PIN is missing. Please sign out and sign in again to place orders.',
        primaryLabel: 'Got It',
      });
      return;
    }

    if (cartTotalItems === 0) {
      isSubmittingRef.current = false;
      setShowConfirm(false);
      openErrorSheet({
        kind: 'error',
        title: 'Cart is Empty',
        message: 'Add at least one item from the menu before checking out.',
        primaryLabel: 'Got It',
      });
      return;
    }

    const missingMetadata = cartItems.some((c) => !c.skid || !c.tb);
    if (missingMetadata) {
      isSubmittingRef.current = false;
      setShowConfirm(false);
      openErrorSheet({
        kind: 'error',
        title: 'Cart Out of Date',
        message: 'Your cart contains outdated items. Please clear it and add items again from the menu.',
        primaryLabel: 'Update Cart',
      });
      return;
    }

    if (!acquireCheckoutLock('cart')) {
      isSubmittingRef.current = false;
      setShowConfirm(false);
      openErrorSheet({
        kind: 'error',
        title: 'Checkout In Progress',
        message: 'Another checkout is already in progress. Wait a moment and try again.',
        primaryLabel: 'Got It',
      });
      return;
    }

    setLoading(true);
    let attemptedPayment: PendingPayment | null = null;
    const attemptDate = getInternetDate();
    const balanceBeforeAttempt =
      hasBalance && walletBalance !== null ? walletBalance : Number.NaN;

    const finalizeSuccessfulOrder = (confirmedOrderNo: string) => {
      const summarySnapshot = cartItems
        .map((it) => `${it.quantity}× ${toDisplayTitleCase(it.ides)}`)
        .join(', ');
      const itemsSnapshot: PlacedOrderItem[] = cartItems.map((it) => ({
        qty: Number(it.quantity) || 1,
        name: toDisplayTitleCase(it.ides),
        lineTotal: (Number(it.quantity) || 1) * (Number(it.rt) || 0),
      }));
      const mealSlotSnapshot = cartItems[0]?.sname || 'Meal';
      const totalSnapshot = cartTotalPrice;
      const remainingSnapshot =
        hasBalance && walletBalance !== null ? walletBalance - totalSnapshot : null;

      void pendingPayments.clear(session.regNo).catch(() => {});

      // Fire-and-forget cache sync in background
      Promise.allSettled([
        api.getOrderHistory(session.internalId),
        api.getQRData(confirmedOrderNo).then((raw) => {
          if (raw) {
            const clean = String(raw).replace(/^"|"$/g, '').trim();
            setQrUri(`data:image/png;base64,${clean}`);
          }
        }),
        api.getBalance(session.regNo),
      ]).catch((err) => console.error('Failed to sync offline history', err));

      lastSuccessfulOrderGuard = {
        fingerprint: buildCartFingerprint(cartItems),
        placedAtMs: Date.now(),
      };
      clearCart();
      setCart({});
      setNeedsBalanceReload(true);
      setShowConfirm(false);
      closeSheet();
      hapticSuccess();
      setPlacedOrder({
        orderId: confirmedOrderNo,
        mealSlot: String(mealSlotSnapshot),
        timeLabel: formatCurrentTimeLabel(attemptDate),
        itemSummary: summarySnapshot,
        items: itemsSnapshot,
        totalAmount: totalSnapshot,
        remainingBalance: remainingSnapshot,
      });
    };

    try {
      const date = attemptDate;
      const day = date.getDate();
      const month = date.getMonth();
      const year = date.getFullYear();
      const dayOfWeek = date.getDay();

      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const dateStr = `${day.toString().padStart(2, '0')}-${monthNames[month]}-${year}`;
      const dayNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
      const currentDay = dayNames[dayOfWeek];

      // Step 1: Generate Order ID
      const orderData = await api.getOrderDetails(session.internalId, '1');
      if (!orderData || !Array.isArray(orderData) || orderData.length === 0) {
        throw new Error('Failed to generate order ID');
      }
      const orderNo = String(orderData[0].OrderNo || orderData[0].OrderNumber || '');

      // Step 2: Insert Items Payload
      const insertPayload = {
        items: cartItems.map((c) => ({
          productId: `${c.skid}_${c.pid}_${c.tb}`,
          quantity: c.quantity,
          ides: c.ides,
          rt: c.rt,
          amt: c.rt * c.quantity,
          tp: c.type || 'P',
          odt: dateStr,
          odtdes: currentDay,
          tb: c.tb,
          pid: c.pid,
          dtstr: dateStr,
          ldes: c.ldes || '',
          cal: '',
          sname: c.sname,
          skid: c.skid?.toString(),
          flag: 1,
          optcls: '',
        })),
        OrderNumber: orderNo,
        TableNo: '1',
        ItemTotal: Number(cartTotalPrice).toFixed(2),
        OutLetId: '2',
        MobileNo: session.internalId,
        RefNo: '',
      };

      let insertSuccess = false;
      for (let attempt = 1; attempt <= 4; attempt++) {
        const delayMs = attempt === 1 ? 250 : attempt === 2 ? 1000 : 2000;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const insertRes = await api.placeOrder(insertPayload);
        if (insertRes != 0 && insertRes !== '0') {
          insertSuccess = true;
          break;
        }
        if (attempt < 4) {
          console.warn(`[Checkout] Attempt ${attempt} failed to insert. Retrying...`);
        }
      }

      if (!insertSuccess) {
        throw new Error('The item may be out of stock or the stall might be closed.');
      }

      // Step 3: Single-attempt OnlineWPayment
      const payment: PendingPayment = {
        orderNo,
        amount: cartTotalPrice,
        balanceBefore: balanceBeforeAttempt,
        startedAtMs: Date.now(),
      };
      if (!isDemoMode()) {
        // Saved first so an app kill during payment cannot hide it from the next checkout
        await pendingPayments
          .save(session.regNo, payment)
          .catch((err) => console.warn('Failed to save pending payment', err));
      }
      attemptedPayment = payment;
      const paymentPayload = {
        MobileNo: session.internalId,
        OrderNumber: orderNo,
        OrderAmount: Number(cartTotalPrice).toFixed(2),
        ouid: '2',
        Otp: session.pin,
        p1: session.regNo,
      };

      const payRes = await api.payOrder(paymentPayload);

      if (typeof payRes === 'string' && payRes.startsWith('1|')) {
        finalizeSuccessfulOrder(orderNo);
      } else {
        throw new Error('Payment could not be confirmed or PIN was rejected.');
      }
    } catch (e: any) {
      console.error(e);
      setShowConfirm(false);
      const detail = e?.message || 'An unexpected error occurred during checkout.';

      if (attemptedPayment?.orderNo) {
        openErrorSheet({
          kind: 'verifying',
          title: 'Verifying order status…',
          message: 'Checking Order History and your wallet balance to confirm whether your order went through.',
          primaryLabel: 'Verifying…',
        });

        const reconciled = await checkPaymentOutcome(session, attemptedPayment);

        if (reconciled.outcome === 'CONFIRMED') {
          finalizeSuccessfulOrder(attemptedPayment.orderNo);
        } else if (reconciled.outcome === 'FAILED_SAFE_RETRY') {
          await pendingPayments.clear(session.regNo).catch(() => {});
          openErrorSheet({
            kind: 'retryable_error',
            title: 'Order Failed',
            message: `${reconciled.reason}. No money was deducted — you can safely retry your order.`,
            detail,
            primaryLabel: 'Retry Order',
            secondaryLabel: 'Dismiss',
          });
        } else if (reconciled.outcome === 'FAILED_BALANCE_CHANGED') {
          openErrorSheet({
            kind: 'needs_check',
            title: 'Order Failed',
            message: reconciled.reason,
            detail,
            primaryLabel: 'Check Order History',
            secondaryLabel: 'Dismiss',
          });
        } else {
          openErrorSheet({
            kind: 'needs_check',
            title: 'Order Status Unclear',
            message: `${reconciled.reason}. Please check Order History before placing this order again.`,
            detail,
            primaryLabel: 'Check Order History',
            secondaryLabel: 'Dismiss',
          });
        }
      } else if (attemptedPayment) {
        openErrorSheet({
          kind: 'needs_check',
          title: 'Order Status Unclear',
          message:
            'Your payment may have gone through. Please check Order History before placing this order again.',
          detail,
          primaryLabel: 'Check Order History',
          secondaryLabel: 'Dismiss',
        });
      } else {
        openErrorSheet({
          kind: 'error',
          title: 'Could Not Place Order',
          message: detail,
          primaryLabel: 'Got It',
        });
      }
    } finally {
      releaseCheckoutLock('cart');
      setLoading(false);
      isSubmittingRef.current = false;
    }
  };

  const handleClearCart = useCallback(() => {
    hapticHeavy();
    showDialog({
      title: 'Clear cart?',
      message: 'Remove all items from your cart and return to the menu?',
      tone: 'danger',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        {
          label: 'Clear',
          variant: 'danger',
          onPress: () => {
            clearCart();
            setCart({});
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/home');
            }
          },
        },
      ],
    });
  }, [router, showDialog]);

  /** Settles a payment left unresolved by an earlier checkout. Returns true when it is safe to order. */
  const settlePendingPayment = useCallback(async (): Promise<boolean> => {
    if (isDemoMode()) return true;
    const session = getSession();
    const pending = await pendingPayments.load(session.regNo);
    if (!pending) return true;

    openErrorSheet({
      kind: 'verifying',
      title: 'Checking your last order…',
      message: `Order #${pending.orderNo} was never confirmed. Checking whether it went through before you order again.`,
      primaryLabel: 'Verifying…',
    });
    const reconciled = await checkPaymentOutcome(session, pending, 0);

    if (reconciled.outcome === 'FAILED_SAFE_RETRY') {
      await pendingPayments.clear(session.regNo).catch(() => {});
      closeSheet();
      return true;
    }

    if (reconciled.outcome === 'CONFIRMED') {
      await pendingPayments.clear(session.regNo).catch(() => {});
      setNeedsBalanceReload(true);
      openErrorSheet({
        kind: 'needs_check',
        title: 'Your Last Order Went Through',
        message: `Order #${pending.orderNo} was placed and paid. Check Order History before ordering again.`,
        primaryLabel: 'Check Order History',
        secondaryLabel: 'Dismiss',
      });
      return false;
    }

    closeSheet();
    showDialog({
      title: 'Last Order Still Unclear',
      message: `${reconciled.reason}. Order #${pending.orderNo} may already be paid, so ordering again could charge you twice.`,
      tone: 'warning',
      actions: [
        {
          label: 'Order Anyway',
          variant: 'secondary',
          onPress: () => {
            void pendingPayments.clear(session.regNo).catch(() => {});
            setShowConfirm(true);
          },
        },
        {
          label: 'Check History',
          variant: 'primary',
          onPress: () => router.replace('/history?forceRefresh=1'),
        },
      ],
    });
    return false;
  }, [closeSheet, openErrorSheet, router, showDialog]);

  const handlePayPillPress = useCallback(async () => {
    if (isSubmittingRef.current || loading || cartTotalItems === 0) return;
    isSubmittingRef.current = true;
    try {
      if (!(await settlePendingPayment())) return;
    } finally {
      isSubmittingRef.current = false;
    }
    const fp = buildCartFingerprint(cartItems);
    const guard = isDemoMode() ? null : lastSuccessfulOrderGuard;
    if (guard && guard.fingerprint === fp) {
      const elapsedMs = Date.now() - guard.placedAtMs;
      if (elapsedMs < DUPLICATE_ORDER_WINDOW_MS) {
        const secsAgo = Math.max(1, Math.round(elapsedMs / 1000));
        showDialog({
          title: 'Possible Duplicate Order',
          message: `You just placed this order ${secsAgo} second${secsAgo === 1 ? '' : 's'} ago — place again?`,
          tone: 'warning',
          actions: [
            { label: 'Cancel', variant: 'secondary' },
            {
              label: 'Place Again',
              variant: 'primary',
              onPress: () => setShowConfirm(true),
            },
          ],
        });
        return;
      }
    }
    hapticTap();
    setShowConfirm(true);
  }, [cartItems, cartTotalItems, loading, settlePendingPayment, showDialog]);

  // Option B — Ticket Stamp / Slide-Up Pass Success View
  const cartScrollRef = useRef<ScrollView>(null);
  const appStateRef = useRef(AppState.currentState);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if ((prev === 'background' || prev === 'inactive') && nextState === 'active') {
        cartScrollRef.current?.scrollTo({ y: 0, animated: true });
      }
    });
    return () => sub.remove();
  }, []);

  if (placedOrder) {
    const accentSvgHex = colors.isMaterialYou
      ? colors.accentFallbackHex
      : typeof colors.accent === 'string'
        ? colors.accent
        : colors.accentFallbackHex;
    const ticketNotchY = ticketTopHeight > 0 ? ticketTopHeight + 12 : ticketSize.h * 0.54;
    const ticketPath =
      ticketSize.w > 0 && ticketSize.h > 0
        ? buildNotchedTicketPath(ticketSize.w, ticketSize.h, ticketNotchY)
        : '';
    const ticketStroke = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(17, 17, 19, 0.10)';
    const topPad = Math.max(insets.top, 20);
    const resolvedCenterY = checkCenterY > 0 ? checkCenterY : topPad + 110;

    return (
      <View
        style={[
          styles.successContainer,
          {
            paddingTop: topPad,
            paddingBottom: Math.max(insets.bottom, 20) + 12,
          },
        ]}
      >
        <Stack.Screen options={{ headerShown: false }} />

        {/* Full-Screen Shockwave Wash + Centered Radial Glow anchored behind checkmark */}
        <View style={styles.ocBgLayer} pointerEvents="none">
          <View style={[styles.ambientGlowWrap, { top: resolvedCenterY - 170 }]}>
            <Svg width={340} height={340} viewBox="0 0 200 200">
              <Defs>
                <RadialGradient id="ocAccentGlow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.28' : '0.20'} />
                  <Stop offset="42%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.09' : '0.06'} />
                  <Stop offset="72%" stopColor={accentSvgHex} stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Circle cx={100} cy={100} r={100} fill="url(#ocAccentGlow)" />
            </Svg>
          </View>

          {!reduceMotion && (
            <View style={[styles.shockwaveOrigin, { top: resolvedCenterY - 260 }]}>
              <Reanimated.View style={[styles.shockwaveSvgWrap, shockBurstStyle]}>
                <Svg width={520} height={520} viewBox="0 0 200 200">
                  <Defs>
                    <RadialGradient id="ocShockBurst" cx="50%" cy="50%" r="50%">
                      <Stop offset="0%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="46%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="68%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.34' : '0.24'} />
                      <Stop offset="86%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.15' : '0.10'} />
                      <Stop offset="100%" stopColor={accentSvgHex} stopOpacity="0" />
                    </RadialGradient>
                  </Defs>
                  <Circle cx={100} cy={100} r={100} fill="url(#ocShockBurst)" />
                </Svg>
              </Reanimated.View>

              <Reanimated.View style={[styles.shockwaveSvgWrap, shockWash1Style]}>
                <Svg width={520} height={520} viewBox="0 0 200 200">
                  <Defs>
                    <RadialGradient id="ocShockWash1" cx="50%" cy="50%" r="50%">
                      <Stop offset="0%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="46%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="68%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.22' : '0.16'} />
                      <Stop offset="86%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.10' : '0.07'} />
                      <Stop offset="100%" stopColor={accentSvgHex} stopOpacity="0" />
                    </RadialGradient>
                  </Defs>
                  <Circle cx={100} cy={100} r={100} fill="url(#ocShockWash1)" />
                </Svg>
              </Reanimated.View>

              <Reanimated.View style={[styles.shockwaveSvgWrap, shockWash2Style]}>
                <Svg width={520} height={520} viewBox="0 0 200 200">
                  <Defs>
                    <RadialGradient id="ocShockWash2" cx="50%" cy="50%" r="50%">
                      <Stop offset="0%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="46%" stopColor={accentSvgHex} stopOpacity="0" />
                      <Stop offset="68%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.20' : '0.14'} />
                      <Stop offset="86%" stopColor={accentSvgHex} stopOpacity={isDark ? '0.09' : '0.06'} />
                      <Stop offset="100%" stopColor={accentSvgHex} stopOpacity="0" />
                    </RadialGradient>
                  </Defs>
                  <Circle cx={100} cy={100} r={100} fill="url(#ocShockWash2)" />
                </Svg>
              </Reanimated.View>
            </View>
          )}
        </View>

        <ScrollView
          contentContainerStyle={styles.successScrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Loop-Draw Ring + Checkmark */}
          <View
            style={styles.morphWrap}
            onLayout={(ev) => {
              const { y, height } = ev.nativeEvent.layout;
              const nextY = topPad + y + height / 2;
              if (Math.abs(nextY - checkCenterY) > 1) {
                setCheckCenterY(nextY);
              }
            }}
          >
            <Svg width={86} height={86} viewBox="0 0 86 86">
              <Circle
                cx={43}
                cy={43}
                r={RING_RADIUS}
                fill={accentSvgHex}
                fillOpacity={isDark ? 0.11 : 0.09}
                stroke={accentSvgHex}
                strokeOpacity={isDark ? 0.22 : 0.18}
                strokeWidth={3.5}
              />
              <AnimatedCircle
                cx={43}
                cy={43}
                r={RING_RADIUS}
                fill="none"
                stroke={accentSvgHex}
                strokeWidth={3.5}
                strokeLinecap="round"
                strokeDasharray={`${RING_CIRC}`}
                animatedProps={ringAnimProps}
                transform="rotate(-90 43 43)"
              />
            </Svg>

            <Reanimated.View style={[styles.checkOverlay, tickGroupStyle]}>
              <Svg width={40} height={40} viewBox="0 0 40 40" fill="none">
                <AnimatedPath
                  d="M10.5 20.5L17 27L30 13"
                  stroke={accentSvgHex}
                  strokeWidth={3.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={`${CHECK_PATH_LEN}`}
                  animatedProps={checkAnimProps}
                />
              </Svg>
            </Reanimated.View>
          </View>

          <Reanimated.View style={stagger1Style}>
            <Text style={styles.successTitle}>Order Confirmed!</Text>
          </Reanimated.View>

          <Reanimated.View style={stagger2Style}>
            <Text style={[styles.successSub, { color: colors.accent }]}>
              -{formatRupee(placedOrder.totalAmount)} deducted
            </Text>
          </Reanimated.View>

          {/* Concept 1 Digital Meal Ticket (No card-level shimmer) */}
          <Reanimated.View
            style={[
              styles.ticketOuter,
              ticketSize.w === 0 && styles.ticketFallback,
              stagger3Style,
            ]}
            onLayout={(ev) => {
              const { width, height } = ev.nativeEvent.layout;
              if (Math.abs(width - ticketSize.w) > 0.5 || Math.abs(height - ticketSize.h) > 0.5) {
                setTicketSize({ w: width, h: height });
              }
            }}
          >
            {ticketPath.length > 0 && (
              <View style={StyleSheet.absoluteFill} pointerEvents="none">
                <Svg width={ticketSize.w} height={ticketSize.h} viewBox={`0 0 ${ticketSize.w} ${ticketSize.h}`}>
                  <Path d={ticketPath} fill={colors.surface} />
                  <Path d={ticketPath} fill="none" stroke={ticketStroke} strokeWidth={1.2} />
                </Svg>
              </View>
            )}

            <View
              style={styles.ticketTopSection}
              onLayout={(ev) => {
                const h = ev.nativeEvent.layout.height;
                if (h > 0 && Math.abs(h - ticketTopHeight) > 0.5) {
                  setTicketTopHeight(h);
                }
              }}
            >
              <View style={styles.ticketHeaderRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.ticketEyebrow}>MEAL PASS</Text>
                  <Text style={styles.ticketSlotVal} numberOfLines={1}>
                    {`${toDisplayTitleCase(placedOrder.mealSlot)} · ${placedOrder.timeLabel}`}
                  </Text>
                </View>
                <View style={styles.miniActivePill}>
                  <View style={styles.liveDotWrap}>
                    {!reduceMotion && <Reanimated.View style={[styles.liveDotRing, liveDotRingStyle]} />}
                    <View style={styles.miniActiveDot} />
                  </View>
                  <Text style={styles.miniActiveText}>Active</Text>
                </View>
              </View>

              <View style={styles.ticketItemsList}>
                {placedOrder.items.map((it, idx) => (
                  <View key={idx} style={styles.ticketItemRow}>
                    <View style={styles.ticketItemLeft}>
                      <View style={styles.ticketQtyBadge}>
                        <Text style={styles.ticketQtyText}>{it.qty}×</Text>
                      </View>
                      <Text style={styles.ticketItemName} numberOfLines={1}>
                        {it.name}
                      </Text>
                    </View>
                    <Text style={styles.ticketItemPrice}>{formatRupee(it.lineTotal)}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.dashedDividerClip} pointerEvents="none">
              <View style={styles.dashedDividerLine} />
            </View>

            <View style={styles.ticketBottomSection}>
              {placedOrder.remainingBalance !== null && (
                <View style={styles.ticketWalletRow}>
                  <Text style={styles.ticketWalletLabel}>Wallet Balance</Text>
                  <View style={styles.balancePill}>
                    <Text style={styles.balancePillText}>
                      {formatRupee(placedOrder.remainingBalance)} remaining
                    </Text>
                  </View>
                </View>
              )}

              <ScalePressable
                haptic="none"
                style={[styles.openQrBtn, { backgroundColor: colors.accent }]}
                onLayout={(ev) => {
                  const w = ev.nativeEvent.layout.width;
                  if (w > 0 && Math.abs(w - qrBtnWidth) > 0.5) {
                    setQrBtnWidth(w);
                  }
                }}
                onPress={() => void openPlacedOrderQr()}
              >
                {!reduceMotion && qrBtnWidth > 0 && (
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: 14 }]}>
                    <Reanimated.View
                      style={[
                        { position: 'absolute', top: 0, bottom: 0, left: 0, width: 110 },
                        ctaSheenStyle,
                      ]}
                    >
                      <Svg width={110} height={52} viewBox="0 0 110 52">
                        <Defs>
                          <LinearGradient id="ocCtaSheen" x1="0" y1="0" x2="1" y2="0">
                            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                            <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.32" />
                            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                          </LinearGradient>
                        </Defs>
                        <Rect x={0} y={0} width={110} height={52} fill="url(#ocCtaSheen)" />
                      </Svg>
                    </Reanimated.View>
                  </View>
                )}
                <Ionicons name="qr-code-outline" size={18} color={colors.onAccent} />
                <Text style={[styles.openQrBtnText, { color: colors.onAccent }]}>Open QR Pass</Text>
              </ScalePressable>
            </View>
          </Reanimated.View>

          <Reanimated.View style={[stagger4Style, { width: '100%', alignItems: 'center' }]}>
            <ScalePressable
              haptic="none"
              style={styles.backToMenuBtn}
              onPress={() => {
                hapticTap();
                if (router.canGoBack()) {
                  router.back();
                } else {
                  router.replace('/home');
                }
              }}
            >
              <Text style={styles.backToMenuText}>Back to Menu</Text>
            </ScalePressable>
          </Reanimated.View>
        </ScrollView>

        <QrPassModal
          visible={qrModalVisible}
          qrUri={qrUri}
          loading={qrLoading}
          orderId={placedOrder.orderId}
          mealSlot={placedOrder.mealSlot}
          itemSummary={placedOrder.itemSummary}
          brightnessBoosted={autoBrightness && Platform.OS !== 'web'}
          onClose={() => setQrModalVisible(false)}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          headerShown: true,
          headerRight: () =>
            cartItems.length > 0 && !placedOrder ? (
              <ScalePressable
                haptic="none"
                onPress={handleClearCart}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                accessibilityLabel="Clear cart"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: isDark
                    ? 'rgba(239, 68, 68, 0.14)'
                    : 'rgba(220, 38, 38, 0.10)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons
                  name="trash-outline"
                  size={19}
                  color={isDark ? '#F87171' : '#DC2626'}
                />
              </ScalePressable>
            ) : null,
        }}
      />
      <DemoModeBanner compact />
      {cartItems.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="bag-outline" size={44} color={colors.textMuted} />
          <Text style={styles.emptyTitle}>Your Cart is Empty</Text>
          <Text style={styles.emptySub}>Add items from the menu to start your order.</Text>
          <ScalePressable
            style={styles.browseBtn}
            onPress={() => router.back()}
          >
            <Text style={styles.browseBtnText}>Back to Menu</Text>
          </ScalePressable>
        </View>
      ) : (
        <>
          <ScrollView
            ref={cartScrollRef}
            contentContainerStyle={[
              styles.scroll,
              { paddingBottom: Math.max(insets.bottom, 16) + 96 },
            ]}
          >
            <Text style={styles.sectionEyebrow}>
              {`${toDisplayTitleCase(cartItems[0]?.sname || 'Order')} · ${cartTotalItems} ${
                cartTotalItems === 1 ? 'Item' : 'Items'
              }`}
            </Text>

            {/* Option A — Elevated Clean Cart Item Cards with Swipe-to-Remove */}
            {cartItems.map((item) => (
              <SwipeableCartRow
                key={String(item.pid)}
                isDark={isDark}
                onDelete={() => {
                  const next = { ...cart };
                  delete next[String(item.pid)];
                  setCart(next);
                  updateCart(next);
                }}
              >
              <View style={[styles.cartItemCard, { marginBottom: 0 }]}>
                <View style={styles.thumbWrap}>
                  {item.img ? (
                    <ExpoImage
                      source={{ uri: item.img }}
                      style={styles.thumbImg}
                      contentFit="cover"
                      transition={150}
                    />
                  ) : (
                    <Ionicons name="fast-food-outline" size={24} color={colors.textMuted} />
                  )}
                </View>

                <View style={styles.itemMeta}>
                  <Text style={styles.itemName} numberOfLines={2}>
                    {toDisplayTitleCase(item.ides)}
                  </Text>
                  <Text style={styles.itemSub} numberOfLines={1}>
                    {item.skudes
                      ? `${toDisplayTitleCase(item.skudes)} · ${formatRupee(item.rt)}`
                      : `${formatRupee(item.rt)} each`}
                  </Text>
                </View>

                <View style={styles.itemRight}>
                  <Text style={styles.itemLinePrice}>
                    {formatRupee(item.rt * item.quantity)}
                  </Text>
                  <View style={styles.stepper}>
                    <ScalePressable
                      haptic="none"
                      style={styles.stepperBtn}
                      onPress={() => removeFromCart(item)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessibilityLabel={`Decrease ${item.ides}`}
                    >
                      <Ionicons name="remove" size={14} color={colors.accent} />
                    </ScalePressable>
                    <RollingNumber
                      value={String(item.quantity)}
                      lineHeight={16}
                      textStyle={{ fontSize: 12.5, fontWeight: '800', color: colors.text }}
                      containerStyle={{ minWidth: 18, justifyContent: 'center', alignItems: 'center' }}
                    />
                    <ScalePressable
                      haptic="none"
                      style={styles.stepperBtn}
                      onPress={() => addToCart(item)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessibilityLabel={`Increase ${item.ides}`}
                    >
                      <Ionicons name="add" size={14} color={colors.accent} />
                    </ScalePressable>
                  </View>
                </View>
              </View>
              </SwipeableCartRow>
            ))}

            {/* Bill & Wallet Summary Card */}
            <View style={styles.summaryCard}>
              <Text style={styles.summaryTitle}>Bill & Wallet Summary</Text>

              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Subtotal</Text>
                <Text style={styles.sumValue}>{formatRupee(cartTotalPrice)}</Text>
              </View>

              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Current Wallet Balance</Text>
                <Text style={styles.sumValue}>
                  {hasBalance ? formatRupee(walletBalance) : '—'}
                </Text>
              </View>

              <View style={styles.sumDivider} />

              <View style={styles.sumRow}>
                <Text style={styles.sumTotalLabel}>Balance After Order</Text>
                {remainingBalance !== null ? (
                  <View style={styles.deltaRow}>
                    <Text style={styles.deltaOld}>{formatRupee(walletBalance)}</Text>
                    <Text style={styles.deltaArrow}>→</Text>
                    <Text
                      style={[
                        styles.deltaNew,
                        isInsufficient && styles.deltaDanger,
                      ]}
                    >
                      {formatRupee(remainingBalance)}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.sumValue}>—</Text>
                )}
              </View>

              {isInsufficient && (
                <Text style={styles.insufficientHint}>
                  Wallet balance may be insufficient for this order.
                </Text>
              )}
            </View>
          </ScrollView>

          {/* Sticky Bottom Full-Pill CTA */}
          <View
            style={[
              styles.stickyFooter,
              { paddingBottom: Math.max(insets.bottom, 14) + 8 },
            ]}
          >
            <ScalePressable
              style={[
                styles.payPillBtn,
                (loading || cartTotalItems === 0) && { opacity: 0.7 },
              ]}
              onPress={() => void handlePayPillPress()}
              disabled={loading || cartTotalItems === 0}
            >
              {loading ? (
                <ActivityIndicator color={colors.onAccent} />
              ) : (
                <Text style={styles.payPillText}>
                  Pay {formatRupee(cartTotalPrice)}
                </Text>
              )}
            </ScalePressable>
          </View>
        </>
      )}

      {/* Confirm Order Slide-Up Bottom Sheet */}
      <AnimatedModalShell
        visible={showConfirm}
        variant="sheet"
        swipeToDismiss={!loading}
        dismissible={!loading}
        onRequestClose={() => !loading && setShowConfirm(false)}
        contentStyle={[
          styles.confirmSheetCard,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
        <View style={styles.dragHandle} />

        <View style={styles.confirmSheetHeader}>
          <Text style={styles.confirmSheetTitle}>Confirm Order</Text>
          <View style={styles.confirmSlotPill}>
            <Text style={styles.confirmSlotPillText}>
              {`${toDisplayTitleCase(cartItems[0]?.sname || 'Meal')} · ${cartTotalItems} ${
                cartTotalItems === 1 ? 'item' : 'items'
              }`}
            </Text>
          </View>
        </View>

        <View style={styles.confirmSummaryBox}>
          <Text style={styles.confirmItemsLine} numberOfLines={2}>
            {cartItems.map((it) => `${it.quantity}× ${toDisplayTitleCase(it.ides)}`).join(', ')}
          </Text>
          <View style={styles.confirmWalletRow}>
            <Text style={styles.confirmWalletLabel}>Wallet Balance</Text>
            {remainingBalance !== null ? (
              <View style={styles.deltaRow}>
                <Text style={styles.deltaOld}>{formatRupee(walletBalance)}</Text>
                <Text style={styles.deltaArrow}>→</Text>
                <Text style={[styles.deltaNew, isInsufficient && styles.deltaDanger]}>
                  {formatRupee(remainingBalance)}
                </Text>
              </View>
            ) : (
              <Text style={styles.sumValue}>—</Text>
            )}
          </View>
        </View>

        <View style={styles.confirmSheetActions}>
          <ScalePressable
            style={[
              styles.confirmSheetPayBtn,
              loading && { opacity: 0.7 },
            ]}
            onPress={() => void handleCheckout()}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={isDark ? '#000000' : '#FFFFFF'} size="small" />
            ) : (
              <Text style={styles.confirmSheetPayText}>
                Confirm &amp; Pay {formatRupee(cartTotalPrice)}
              </Text>
            )}
          </ScalePressable>
        </View>
      </AnimatedModalShell>

      {/* Option A — Reusable Custom Bottom Sheet for Errors & NEEDS_CHECK */}
      <AnimatedModalShell
        visible={sheet.visible}
        variant="sheet"
        dismissible={sheet.kind !== 'verifying'}
        onRequestClose={() => {
          if (sheet.kind !== 'verifying') closeSheet();
        }}
        contentStyle={[
          styles.sheetCard,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
            <View style={styles.dragHandle} />

            <View
              style={[
                styles.sheetIconBadge,
                sheet.kind === 'needs_check' || sheet.kind === 'verifying'
                  ? styles.sheetIconAmber
                  : styles.sheetIconRed,
              ]}
            >
              {sheet.kind === 'verifying' ? (
                <ActivityIndicator
                  size="small"
                  color={isDark ? '#FBBF24' : '#B45309'}
                />
              ) : (
                <Ionicons
                  name={
                    sheet.kind === 'needs_check'
                      ? 'warning-outline'
                      : 'alert-circle-outline'
                  }
                  size={26}
                  color={
                    sheet.kind === 'needs_check'
                      ? isDark
                        ? '#FBBF24'
                        : '#B45309'
                      : isDark
                        ? '#F87171'
                        : '#B91C1C'
                  }
                />
              )}
            </View>

            <Text style={styles.sheetTitle}>{sheet.title}</Text>
            <Text style={styles.sheetMessage}>{sheet.message}</Text>

            {sheet.detail ? (
              <Text style={styles.sheetDetail} numberOfLines={2}>
                {sheet.detail}
              </Text>
            ) : null}

            <View style={styles.sheetActions}>
              <ScalePressable
                style={[
                  styles.sheetPrimaryBtn,
                  sheet.kind === 'verifying' && { opacity: 0.7 },
                ]}
                disabled={sheet.kind === 'verifying'}
                onPress={() => {
                  const kind = sheet.kind;
                  closeSheet();
                  if (kind === 'needs_check') {
                    router.replace('/history?forceRefresh=1');
                  } else if (kind === 'retryable_error') {
                    void handleCheckout();
                  }
                }}
              >
                <Text style={styles.sheetPrimaryText}>{sheet.primaryLabel}</Text>
              </ScalePressable>

              {sheet.secondaryLabel ? (
                <ScalePressable
                  style={styles.sheetSecondaryBtn}
                  onPress={closeSheet}
                >
                  <Text style={styles.sheetSecondaryText}>
                    {sheet.secondaryLabel}
                  </Text>
                </ScalePressable>
              ) : null}
            </View>
      </AnimatedModalShell>
    </View>
  );
}

const createStyles = (isDark: boolean, isAmoled: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    scroll: {
      padding: 16,
      gap: 11,
    },
    sectionEyebrow: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 2,
      paddingHorizontal: 2,
    },

    // Option A Item Cards
    cartItemCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    thumbWrap: {
      width: 56,
      height: 56,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    thumbImg: {
      width: '100%',
      height: '100%',
    },
    itemMeta: {
      flex: 1,
      minWidth: 0,
    },
    itemName: {
      fontSize: 14.5,
      fontWeight: '700',
      color: colors.text,
      lineHeight: 19,
    },
    itemSub: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 3,
    },
    itemRight: {
      alignItems: 'flex-end',
      gap: 8,
      flexShrink: 0,
    },
    itemLinePrice: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    stepper: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
      borderRadius: 999,
      height: 28,
      paddingHorizontal: 2,
    },
    stepperBtn: {
      width: 24,
      height: 24,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepperQty: {
      minWidth: 18,
      textAlign: 'center',
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },

    // Bill & Wallet Summary Card
    summaryCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      marginTop: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      gap: 10,
    },
    summaryTitle: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.text,
      marginBottom: 2,
    },
    sumRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    sumLabel: {
      fontSize: 13,
      color: colors.textSecondary,
    },
    sumValue: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    sumDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.divider,
      marginVertical: 2,
    },
    sumTotalLabel: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text,
    },
    deltaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    deltaOld: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      textDecorationLine: 'line-through',
      fontVariant: ['tabular-nums'],
    },
    deltaArrow: {
      fontSize: 12,
      color: colors.textMuted,
    },
    deltaNew: {
      fontSize: 14,
      fontWeight: '800',
      color: isDark ? '#4ADE80' : '#15803D',
      fontVariant: ['tabular-nums'],
    },
    deltaDanger: {
      color: isDark ? '#F87171' : '#DC2626',
    },
    insufficientHint: {
      fontSize: 11.5,
      fontWeight: '600',
      color: isDark ? '#FCA5A5' : '#B91C1C',
      marginTop: 2,
    },

    // Sticky Footer CTA
    stickyFooter: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: colors.bg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    payPillBtn: {
      width: '100%',
      height: 50,
      borderRadius: 999,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.24,
      shadowRadius: 12,
      elevation: 6,
    },
    payPillText: {
      fontSize: 15.5,
      fontWeight: '800',
      color: colors.onAccent,
      fontVariant: ['tabular-nums'],
    },

    // Empty state
    emptyWrap: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 28,
      gap: 10,
    },
    emptyTitle: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.text,
    },
    emptySub: {
      fontSize: 13.5,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    browseBtn: {
      marginTop: 8,
      paddingHorizontal: 22,
      paddingVertical: 11,
      borderRadius: 999,
      backgroundColor: colors.accent,
    },
    browseBtnText: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.onAccent,
    },

    // Confirm Order Bottom Sheet
    confirmSheetCard: {
      backgroundColor: isDark ? '#0A0A0C' : colors.surface,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      paddingHorizontal: 20,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? 'rgba(255, 255, 255, 0.14)' : colors.border,
      gap: 14,
    },
    confirmSheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    confirmSheetTitle: {
      fontSize: 19,
      fontWeight: '800',
      letterSpacing: -0.3,
      color: colors.text,
    },
    confirmSlotPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    confirmSlotPillText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.accent,
    },
    confirmSummaryBox: {
      backgroundColor: colors.elevated,
      borderRadius: 16,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      gap: 12,
    },
    confirmItemsLine: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textSecondary,
      lineHeight: 19,
    },
    confirmWalletRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    confirmWalletLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    confirmSheetActions: {
      marginTop: 2,
    },
    confirmSheetPayBtn: {
      width: '100%',
      height: 50,
      borderRadius: 14,
      backgroundColor: isDark ? '#FFFFFF' : '#000000',
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmSheetPayText: {
      fontSize: 15,
      fontWeight: '800',
      color: isDark ? '#000000' : '#FFFFFF',
      fontVariant: ['tabular-nums'],
    },

    // Order Confirmed Fullscreen + Loop Tick + Digital Meal Ticket
    successContainer: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    ocBgLayer: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      overflow: 'hidden',
    },
    ambientGlowWrap: {
      position: 'absolute',
      left: '50%',
      marginLeft: -170,
      width: 340,
      height: 340,
    },
    shockwaveOrigin: {
      position: 'absolute',
      left: '50%',
      marginLeft: -260,
      width: 520,
      height: 520,
    },
    shockwaveSvgWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      width: 520,
      height: 520,
    },
    successScrollContent: {
      flexGrow: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 16,
    },
    morphWrap: {
      width: 92,
      height: 92,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      marginBottom: 18,
    },
    checkOverlay: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
    },
    successTitle: {
      fontSize: 24,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.4,
      textAlign: 'center',
    },
    successSub: {
      fontSize: 15,
      fontWeight: '700',
      marginTop: 6,
      fontVariant: ['tabular-nums'],
      textAlign: 'center',
    },
    ticketOuter: {
      width: '100%',
      maxWidth: 380,
      marginTop: 24,
      borderRadius: TICKET_CORNER_R,
    },
    ticketFallback: {
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    ticketTopSection: {
      paddingHorizontal: 18,
      paddingTop: 18,
      paddingBottom: 14,
    },
    ticketHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
      marginBottom: 14,
    },
    ticketEyebrow: {
      fontSize: 10.5,
      fontWeight: '700',
      letterSpacing: 0.8,
      color: colors.textMuted,
      textTransform: 'uppercase',
    },
    ticketSlotVal: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.text,
      marginTop: 2,
    },
    miniActivePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    liveDotWrap: {
      width: 8,
      height: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    liveDotRing: {
      position: 'absolute',
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.accent,
    },
    miniActiveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.accent,
    },
    miniActiveText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.accent,
    },
    ticketItemsList: {
      gap: 9,
    },
    ticketItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    ticketItemLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
      gap: 8,
    },
    ticketQtyBadge: {
      minWidth: 26,
      height: 22,
      paddingHorizontal: 6,
      borderRadius: 6,
      backgroundColor: colors.elevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ticketQtyText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    ticketItemName: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.text,
      flex: 1,
    },
    ticketItemPrice: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    dashedDividerClip: {
      height: 1,
      overflow: 'hidden',
      marginHorizontal: 18,
    },
    dashedDividerLine: {
      height: 2,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(17, 17, 19, 0.12)',
    },
    ticketBottomSection: {
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 18,
      gap: 14,
    },
    ticketWalletRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    ticketWalletLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    balancePill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    balancePillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    openQrBtn: {
      width: '100%',
      height: 50,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      overflow: 'hidden',
    },
    openQrBtnText: {
      fontSize: 15,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    backToMenuBtn: {
      marginTop: 14,
      paddingVertical: 10,
      paddingHorizontal: 22,
    },
    backToMenuText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.textSecondary,
    },

    // Option A Custom Bottom Sheet (Error / NEEDS_CHECK)
    sheetBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.72)',
      justifyContent: 'flex-end',
    },
    sheetCard: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: 22,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      alignItems: 'center',
      gap: 11,
    },
    dragHandle: {
      width: 38,
      height: 4,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(17, 17, 19, 0.18)',
      alignSelf: 'center',
      marginBottom: 6,
    },
    sheetIconBadge: {
      width: 54,
      height: 54,
      borderRadius: 27,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
    },
    sheetIconAmber: {
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
      borderColor: isDark ? 'rgba(245, 158, 11, 0.34)' : '#FCD34D',
    },
    sheetIconRed: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEE2E2',
      borderColor: isDark ? 'rgba(239, 68, 68, 0.32)' : '#FCA5A5',
    },
    sheetTitle: {
      fontSize: 20,
      fontWeight: '800',
      color: colors.text,
      textAlign: 'center',
      letterSpacing: -0.2,
    },
    sheetMessage: {
      fontSize: 13.5,
      color: colors.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
      paddingHorizontal: 4,
    },
    sheetDetail: {
      fontSize: 11.5,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 16,
    },
    sheetActions: {
      width: '100%',
      gap: 9,
      marginTop: 6,
    },
    sheetPrimaryBtn: {
      width: '100%',
      height: 48,
      borderRadius: 999,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sheetPrimaryText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.onAccent,
    },
    sheetSecondaryBtn: {
      width: '100%',
      height: 44,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sheetSecondaryText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
  });
