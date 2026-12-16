import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  InteractionManager,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ColorValue,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  AccentBarRefreshIndicator,
  JellyPullItem,
  useJellyPullToRefresh,
} from '../components/JellyPullToRefresh';
import { useFocusEffect, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { api, getIncludeTodayPref, getSession, registerSessionResetListener } from '../utils/api';
import { ordersStore, useOrdersStore } from '../utils/ordersStore';
import { isSuccessOrderStatus, type MappedOrderRecord } from '../utils/orderUtils';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { useWalletStore, walletStore } from '../utils/walletStore';
import { useDemoMode } from '../stores/demoStore';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import {
  computeBudgetRunway,
  computeSpendInsights,
  parseOrderDate,
  type InsightOrderItem,
  type InsightOrderRecord,
  type MealSlotId,
} from '../utils/insights';
import Animated, {
  Easing,
  interpolateColor,
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { RollingNumber } from '../components/RollingNumber';
import { useReduceMotion } from '../utils/motionPrefs';
import { hapticScrubTick, hapticTap } from '../utils/haptics';
import { calculateAllowanceRemainingDays } from '../utils/schedule';
import { getAllowanceEndDayPref } from '../utils/prefs';
import { getSyncedUtcDate } from '../utils/api';

const MAX_ITEM_DETAIL_FETCHES = 50;
const IST_OFFSET_MS = 330 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LEGEND_ROW_HEIGHT = 34;
const LEGEND_ROW_GAP = 4;
const LEGEND_ROW_STEP = LEGEND_ROW_HEIGHT + LEGEND_ROW_GAP;

const EMPTY_INSIGHTS: ReturnType<typeof computeSpendInsights> = {
  weekTotal: 0,
  weekOrderCount: 0,
  monthTotal: 0,
  monthOrderCount: 0,
  totalSuccessOrders: 0,
  avgDailySpend: 0,
  dailyAllowance: 0,
  elapsedDaysInMonth: 0,
  paceStatus: 'NO_BUDGET',
  bySlot: [
    { sessionId: '1', label: 'Breakfast', spend: 0, orderCount: 0 },
    { sessionId: '2', label: 'Lunch', spend: 0, orderCount: 0 },
    { sessionId: '3', label: 'Snacks', spend: 0, orderCount: 0 },
    { sessionId: '4', label: 'Dinner', spend: 0, orderCount: 0 },
  ],
  topItems: [],
};

// Four calm, distinct hex tones (safe for both SVG and RN Views; never PlatformColor)
const SLOT_COLORS_DARK: Record<MealSlotId, string> = {
  '1': '#F59E0B', // Breakfast - warm amber
  '2': '#3B82F6', // Lunch - calm cobalt
  '3': '#10B981', // Snacks - emerald
  '4': '#A78BFA', // Dinner - soft violet
};

const SLOT_COLORS_LIGHT: Record<MealSlotId, string> = {
  '1': '#D97706',
  '2': '#2563EB',
  '3': '#059669',
  '4': '#7C3AED',
};

// In-memory decoded item lines layered over permanent `api.getOrderItems` AsyncStorage cache.
const itemsByOrderIdCache = new Map<string, InsightOrderItem[]>();
let cachedIncludeTodayPref = true;
let cachedAllowanceEndDayPref: number | null = null;
let cachedInsightsKey: {
  ordersRef: readonly unknown[];
  itemMapVersion: number;
  dateKey: string;
  dailyAllowance: number;
  result: ReturnType<typeof computeSpendInsights>;
} | null = null;
let cachedDailyBarsKey: {
  ordersRef: readonly unknown[];
  dateKey: string;
  result: DailyBarDatum[];
} | null = null;

registerSessionResetListener(() => {
  itemsByOrderIdCache.clear();
  cachedIncludeTodayPref = true;
  cachedAllowanceEndDayPref = null;
  cachedInsightsKey = null;
  cachedDailyBarsKey = null;
});

function formatInr(amount: number): string {
  return Math.round(amount).toLocaleString('en-IN');
}

function getDailyBarSeverityColor(
  spend: number,
  dailyAllowance: number,
  avgDailySpend: number,
  isDark: boolean,
): string {
  if (spend <= 0) {
    return isDark ? 'rgba(255,255,255,0.10)' : 'rgba(17,17,19,0.10)';
  }
  if (dailyAllowance > 0 && spend <= dailyAllowance) {
    return isDark ? '#22C55E' : '#16A34A';
  }
  if (avgDailySpend > dailyAllowance) {
    if (spend >= avgDailySpend * 1.25) {
      return isDark ? '#EF4444' : '#DC2626';
    }
    if (spend < avgDailySpend * 0.85) {
      return isDark ? '#60A5FA' : '#3B82F6';
    }
    return isDark ? '#F59E0B' : '#D97706';
  }
  if (dailyAllowance > 0 && spend >= dailyAllowance * 1.35) {
    return isDark ? '#EF4444' : '#DC2626';
  }
  return isDark ? '#F59E0B' : '#D97706';
}

interface DailyBarDatum {
  key: string;
  label: string;
  fullLabel: string;
  spend: number;
  isToday: boolean;
}

function buildLast7DaysIST(orders: readonly InsightOrderRecord[], now: Date): DailyBarDatum[] {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const todayUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());

  const buckets: DailyBarDatum[] = [];
  const bucketMap = new Map<string, DailyBarDatum>();

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayDate = new Date(todayUtc - offset * 86_400_000);
    const y = dayDate.getUTCFullYear();
    const m = dayDate.getUTCMonth();
    const d = dayDate.getUTCDate();
    const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const wd = WEEKDAYS[dayDate.getUTCDay()];
    const datum: DailyBarDatum = {
      key,
      label: wd,
      fullLabel: offset === 0 ? `Today (${wd})` : offset === 1 ? `Yesterday (${wd})` : `${wd}, ${d}`,
      spend: 0,
      isToday: offset === 0,
    };
    buckets.push(datum);
    bucketMap.set(key, datum);
  }

  for (const ord of orders) {
    if (!isSuccessOrderStatus(ord.status)) continue;
    const parsed = parseOrderDate(ord.date);
    if (!parsed) continue;
    const key = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
    const target = bucketMap.get(key);
    if (target) {
      const amount = Number(ord.total);
      if (Number.isFinite(amount) && amount > 0) {
        target.spend += amount;
      }
    }
  }

  return buckets.map((b) => ({ ...b, spend: Math.round(b.spend) }));
}

const EntranceJellyCard = React.memo(function EntranceJellyCard({
  index,
  reduceMotion,
  style,
  children,
}: {
  index: number;
  reduceMotion: boolean;
  style?: any;
  children: React.ReactNode;
}) {
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withDelay(
      index * 55,
      withSpring(1, { damping: 12, stiffness: 160, mass: 0.8 }),
    );
  }, [index, progress, reduceMotion]);

  const entranceStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, progress.value * 1.15)),
    transform: [{ translateY: (1 - progress.value) * 20 }],
  }));

  return <Animated.View style={[style, entranceStyle]}>{children}</Animated.View>;
});

const DailyPaceBar = React.memo(function DailyPaceBar({
  index,
  heightPx,
  fillColor,
  spendLabel,
  dayLabel,
  isToday,
  isSelected,
  dimmed,
  animEpoch,
  reduceMotion,
  textColor,
  mutedColor,
  accentColor,
  accentSoft,
  onPress,
}: {
  index: number;
  heightPx: number;
  fillColor: string;
  spendLabel: string | null;
  dayLabel: string;
  isToday: boolean;
  isSelected: boolean;
  dimmed: boolean;
  animEpoch: SharedValue<number>;
  reduceMotion: boolean;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  accentSoft: ColorValue;
  onPress: (idx: number) => void;
}) {
  const barScaleY = useSharedValue(reduceMotion ? 1 : 0);
  const labelOpacity = useSharedValue(reduceMotion ? 1 : 0);

  useAnimatedReaction(
    () => animEpoch.value,
    (cur, prev) => {
      if (cur > 0 && cur !== prev) {
        if (reduceMotion) {
          barScaleY.value = 1;
          labelOpacity.value = 1;
          return;
        }
        barScaleY.value = 0;
        labelOpacity.value = 0;
        barScaleY.value = withDelay(
          index * 35,
          withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }),
        );
        labelOpacity.value = withDelay(
          index * 35 + 280,
          withTiming(1, { duration: 140, easing: Easing.out(Easing.quad) }),
        );
      }
    },
    [index, reduceMotion],
  );

  const barAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: barScaleY.value }],
  }));

  const labelAnimStyle = useAnimatedStyle(() => ({
    opacity: labelOpacity.value,
  }));

  return (
    <Pressable
      onPress={() => onPress(index)}
      hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
      style={{ flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' }}
      accessibilityRole="button"
      accessibilityLabel={`${dayLabel}: ${spendLabel || '₹0'}`}
    >
      <View style={{ flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center' }}>
        {spendLabel ? (
          <Animated.Text
            numberOfLines={1}
            style={[
              {
                fontSize: 9,
                fontWeight: isSelected ? '700' : '600',
                color: isSelected ? textColor : mutedColor,
                marginBottom: 4,
                fontVariant: ['tabular-nums'],
              },
              labelAnimStyle,
            ]}
          >
            {spendLabel}
          </Animated.Text>
        ) : null}
        <Animated.View
          style={[
            {
              width: 24,
              height: heightPx,
              borderRadius: 6,
              backgroundColor: fillColor,
              opacity: dimmed ? 0.45 : isToday || isSelected ? 1 : 0.85,
              borderWidth: isSelected ? 1.5 : 0,
              borderColor: isSelected ? accentColor : 'transparent',
              transformOrigin: 'bottom',
            },
            barAnimStyle,
          ]}
        />
      </View>
      <View
        style={{
          marginTop: 5,
          paddingHorizontal: 5,
          paddingVertical: 1,
          borderRadius: 6,
          backgroundColor: isSelected ? accentSoft : 'transparent',
        }}
      >
        <Text
          style={{
            fontSize: 10,
            fontWeight: isToday || isSelected ? '700' : '500',
            color: isSelected ? accentColor : isToday ? textColor : mutedColor,
          }}
        >
          {dayLabel}
        </Text>
      </View>
    </Pressable>
  );
});

export default function InsightsScreen() {
  const { isDark, isAmoled, colors } = useAppTheme();
  const styles = useMemo(() => createStyles(isDark, isAmoled, colors), [isDark, isAmoled, colors]);
  const sharedOrders = useOrdersStore();
  const sharedWallet = useWalletStore();

  const initialSyncedNow = getSyncedUtcDate();
  const initialAllowanceState = calculateAllowanceRemainingDays(
    initialSyncedNow,
    cachedIncludeTodayPref,
    cachedAllowanceEndDayPref,
  );
  const initialBal = sharedWallet.balance ?? 0;
  const initialAllowance =
    initialBal > 0 && initialAllowanceState.remainingDays > 0
      ? Number((initialBal / initialAllowanceState.remainingDays).toFixed(2))
      : 0;

  const [itemMapVersion, setItemMapVersion] = useState(0);
  const [dailyAllowance, setDailyAllowance] = useState(initialAllowance);
  const [remainingStayDays, setRemainingStayDays] = useState(initialAllowanceState.remainingDays);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !sharedOrders.loaded && sharedOrders.orders.length === 0);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshAnimNonce, setRefreshAnimNonce] = useState(0);
  const [isScreenReady, setIsScreenReady] = useState(false);
  const demoMode = useDemoMode();

  useEffect(() => {
    itemsByOrderIdCache.clear();
    cachedInsightsKey = null;
    cachedDailyBarsKey = null;
  }, [demoMode]);
  const [activeDonutSlot, setActiveDonutSlot] = useState<MealSlotId | null>(null);
  const [barChartWidth, setBarChartWidth] = useState(0);
  const reduceMotion = useReduceMotion();
  const navigation = useNavigation();
  const insightsScrollRef = useRef<any>(null);
  const appStateRef = useRef(AppState.currentState);
  const lowerFoldFade = useSharedValue(reduceMotion ? 1 : 0);
  const lowerFoldScale = useSharedValue(reduceMotion ? 1 : 0.96);
  const hasReadiedRef = useRef(false);
  const rollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lowerFoldFadeStyle = useAnimatedStyle(() => ({
    opacity: lowerFoldFade.value,
    transform: [{ scale: lowerFoldScale.value }],
  }));

  const walletBalance = sharedWallet.balance ?? 0;

  const orders: InsightOrderRecord[] = useMemo(
    () =>
      sharedOrders.orders.map((ord) => {
        const items = itemsByOrderIdCache.get(ord.orderId);
        return items ? { ...ord, items } : ord;
      }),
    [sharedOrders.orders, itemMapVersion],
  );

  const scrollY = useSharedValue(0);
  const barsAnimEpoch = useSharedValue(0);
  const hasPlayedEntrySpin = useSharedValue(false);
  const isEntrySpinning = useSharedValue(false);
  const donutAngle = useSharedValue(reduceMotion ? 0 : -360);
  const donutPrevTouchAngle = useSharedValue(0);
  const donutAngularVel = useSharedValue(0);
  const donutLastTime = useSharedValue(0);
  const donutLastSliceIdx = useSharedValue(-1);
  const donutUserSpinning = useSharedValue(false);
  const pointerKick = useSharedValue(0);
  const scrubLastIdx = useSharedValue(-1);
  const pillY = useSharedValue(0);
  const pillOpacity = useSharedValue(0);
  const pillSlotIdx = useSharedValue(0);

  useEffect(() => {
    let rafId: number | null = null;
    let secTimer: ReturnType<typeof setTimeout> | null = null;
    const triggerReady = (e?: { data?: { closing?: boolean } }) => {
      if (e?.data?.closing || hasReadiedRef.current) return;
      hasReadiedRef.current = true;
      rafId = requestAnimationFrame(() => {
        barsAnimEpoch.value = barsAnimEpoch.value + 1;
        const {
          targetAngle,
          sessionId: largestSessionId,
          index: largestIdx,
        } = largestDonutInfoRef.current;
        if (reduceMotion) {
          lowerFoldFade.value = 1;
          lowerFoldScale.value = 1;
          donutAngle.value = targetAngle;
          if (largestIdx >= 0 && largestSessionId) {
            donutLastSliceIdx.value = largestIdx;
            setActiveDonutSlot(largestSessionId);
          }
        } else {
          lowerFoldFade.value = withTiming(1, {
            duration: 220,
            easing: Easing.out(Easing.cubic),
          });
          lowerFoldScale.value = withTiming(1, {
            duration: 220,
            easing: Easing.out(Easing.cubic),
          });
          if (!hasPlayedEntrySpin.value) {
            hasPlayedEntrySpin.value = true;
            isEntrySpinning.value = true;
            donutAngle.value = targetAngle - 360;
            donutAngle.value = withTiming(
              targetAngle,
              { duration: 950, easing: Easing.out(Easing.cubic) },
              (finished) => {
                isEntrySpinning.value = false;
                if (finished && largestIdx >= 0 && largestSessionId) {
                  donutLastSliceIdx.value = largestIdx;
                  runOnJS(setActiveDonutSlot)(largestSessionId);
                }
              },
            );
          }
          // Trigger RollingNumber roll +100ms after transitionEnd so digit-column springs don't collide with the landing frame
          if (rollTimerRef.current !== null) {
            clearTimeout(rollTimerRef.current);
          }
          rollTimerRef.current = setTimeout(() => {
            rollTimerRef.current = null;
            setRefreshAnimNonce((n) => n + 1);
          }, 100);
        }
        // Defer React state sync until bar-rise (420ms + 6*35ms = 630ms) completes
        secTimer = setTimeout(() => {
          setIsScreenReady(true);
        }, 660);
      });
    };

    const fallbackTimer = setTimeout(() => triggerReady(), 420);
    const unsubTransition = (navigation as any).addListener('transitionEnd', triggerReady);
    const appSub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if ((prev === 'background' || prev === 'inactive') && nextState === 'active') {
        insightsScrollRef.current?.scrollTo?.({ y: 0, animated: true });
      }
    });

    return () => {
      clearTimeout(fallbackTimer);
      unsubTransition?.();
      appSub.remove();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (rollTimerRef.current !== null) {
        clearTimeout(rollTimerRef.current);
        rollTimerRef.current = null;
      }
      if (secTimer !== null) clearTimeout(secTimer);
    };
  }, [barsAnimEpoch, donutAngle, donutLastSliceIdx, hasPlayedEntrySpin, isEntrySpinning, lowerFoldFade, lowerFoldScale, navigation, reduceMotion]);

  const hydrateMissingOrderItems = useCallback(async (baseOrders: readonly MappedOrderRecord[]) => {
    if (baseOrders.length === 0) return;
    const ordersToFetch = baseOrders
      .filter((o) => isSuccessOrderStatus(o.status) && o.orderId && !itemsByOrderIdCache.has(o.orderId))
      .slice(0, MAX_ITEM_DETAIL_FETCHES);

    if (ordersToFetch.length === 0) return;

    setLoadingItems(true);
    try {
      const chunkSize = 5;
      for (let i = 0; i < ordersToFetch.length; i += chunkSize) {
        const chunk = ordersToFetch.slice(i, i + chunkSize);
        await Promise.allSettled(
          chunk.map(async (ord) => {
            const detailRes = await api.getOrderItems(ord.orderId);
            if (Array.isArray(detailRes)) {
              const mapped: InsightOrderItem[] = detailRes
                .map((d: any) => ({
                  name: String(d.itmdes || d.name || '').trim(),
                  quantity: Number(d.pqty ?? d.qty ?? 1) || 0,
                  total: Number(d.itot ?? d.total ?? 0) || 0,
                }))
                .filter((d) => d.name && d.quantity > 0);
              itemsByOrderIdCache.set(ord.orderId, mapped);
            }
          }),
        );
      }
      setItemMapVersion((v) => v + 1);
    } finally {
      setLoadingItems(false);
    }
  }, []);

  const syncLocalPrefsAndItems = useCallback(
    async (baseOrders: readonly MappedOrderRecord[]) => {
      try {
        const [includeToday, allowanceEndDay] = await Promise.all([
          getIncludeTodayPref().catch(() => cachedIncludeTodayPref),
          getAllowanceEndDayPref().catch(() => cachedAllowanceEndDayPref),
        ]);
        cachedIncludeTodayPref = includeToday;
        cachedAllowanceEndDayPref = allowanceEndDay;

        const balance = walletStore.getSnapshot().balance ?? 0;
        const now = getSyncedUtcDate();
        const { remainingDays } = calculateAllowanceRemainingDays(now, includeToday, allowanceEndDay);
        const nextAllowance =
          balance > 0 && remainingDays > 0 ? Number((balance / remainingDays).toFixed(2)) : 0;
        setRemainingStayDays(remainingDays);
        setDailyAllowance(nextAllowance);
      } catch {
        // Ignore local pref errors; cached defaults remain active
      }
      await hydrateMissingOrderItems(baseOrders);
    },
    [hydrateMissingOrderItems],
  );

  const loadInsights = useCallback(async (isRefresh = false) => {
    const session = getSession();
    if (!session.internalId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (isRefresh) {
      if (rollTimerRef.current !== null) {
        clearTimeout(rollTimerRef.current);
        rollTimerRef.current = null;
      }
      setRefreshing(true);
    } else {
      setIsBackgroundSyncing(true);
    }

    try {
      const [bal, includeToday, allowanceEndDay, baseOrders] = await Promise.all([
        session.regNo
          ? walletStore.refresh(session.regNo, { force: isRefresh }).catch(() => null)
          : Promise.resolve(null),
        getIncludeTodayPref().catch(() => cachedIncludeTodayPref),
        getAllowanceEndDayPref().catch(() => cachedAllowanceEndDayPref),
        ordersStore
          .refresh(session.internalId, { force: isRefresh })
          .catch(() => ordersStore.getSnapshot().orders),
      ]);

      cachedIncludeTodayPref = includeToday;
      cachedAllowanceEndDayPref = allowanceEndDay;

      const balance =
        bal !== null && Number.isFinite(bal) ? bal : (walletStore.getSnapshot().balance ?? 0);
      const now = getSyncedUtcDate();
      const { remainingDays } = calculateAllowanceRemainingDays(now, includeToday, allowanceEndDay);
      const nextAllowance =
        balance > 0 && remainingDays > 0 ? Number((balance / remainingDays).toFixed(2)) : 0;
      setRemainingStayDays(remainingDays);
      setDailyAllowance(nextAllowance);
      setLoading(false);

      await hydrateMissingOrderItems(baseOrders);
    } catch {
      setLoading(false);
      setLoadingItems(false);
    } finally {
      if (isRefresh) {
        barsAnimEpoch.value = barsAnimEpoch.value + 1;
        setRefreshAnimNonce((n) => n + 1);
        const {
          targetAngle,
          sessionId: largestSessionId,
          index: largestIdx,
        } = largestDonutInfoRef.current;
        if (reduceMotion) {
          donutAngle.value = targetAngle;
          if (largestIdx >= 0 && largestSessionId) {
            donutLastSliceIdx.value = largestIdx;
            setActiveDonutSlot(largestSessionId);
          }
        } else {
          const cur = donutAngle.value;
          const turns = Math.ceil((targetAngle - (cur - 360)) / 360);
          const nextTarget = targetAngle - turns * 360;
          isEntrySpinning.value = true;
          donutAngle.value = withTiming(
            nextTarget,
            { duration: 850, easing: Easing.out(Easing.cubic) },
            (finished) => {
              isEntrySpinning.value = false;
              if (finished && largestIdx >= 0 && largestSessionId) {
                donutLastSliceIdx.value = largestIdx;
                runOnJS(setActiveDonutSlot)(largestSessionId);
              }
            },
          );
        }
      }
      setRefreshing(false);
      setIsBackgroundSyncing(false);
    }
  }, [barsAnimEpoch, donutAngle, donutLastSliceIdx, hydrateMissingOrderItems, isEntrySpinning, reduceMotion]);

  useFocusEffect(
    useCallback(() => {
      if (!isScreenReady) return;
      const snap = ordersStore.getSnapshot();
      if (snap.orders.length === 0) {
        void loadInsights(false);
      } else {
        void syncLocalPrefsAndItems(snap.orders);
      }
    }, [isScreenReady, loadInsights, syncLocalPrefsAndItems]),
  );

  const syncedNow = getSyncedUtcDate();
  const syncedDateKey = syncedNow.toDateString();

  const insights = useMemo(() => {
    if (
      cachedInsightsKey &&
      cachedInsightsKey.ordersRef === sharedOrders.orders &&
      cachedInsightsKey.itemMapVersion === itemMapVersion &&
      cachedInsightsKey.dateKey === syncedDateKey &&
      cachedInsightsKey.dailyAllowance === dailyAllowance
    ) {
      return cachedInsightsKey.result;
    }
    const computed = computeSpendInsights({
      orders,
      now: syncedNow,
      dailyAllowance,
    });
    cachedInsightsKey = {
      ordersRef: sharedOrders.orders,
      itemMapVersion,
      dateKey: syncedDateKey,
      dailyAllowance,
      result: computed,
    };
    return computed;
  }, [orders, sharedOrders.orders, itemMapVersion, syncedDateKey, dailyAllowance]);

  const runway = useMemo(
    () =>
      computeBudgetRunway({
        walletBalance,
        avgDailySpend: insights.avgDailySpend,
        remainingDays: remainingStayDays,
      }),
    [walletBalance, insights.avgDailySpend, remainingStayDays],
  );

  const dailyBars = useMemo(() => {
    if (
      cachedDailyBarsKey &&
      cachedDailyBarsKey.ordersRef === sharedOrders.orders &&
      cachedDailyBarsKey.dateKey === syncedDateKey
    ) {
      return cachedDailyBarsKey.result;
    }
    const computed = buildLast7DaysIST(orders, syncedNow);
    cachedDailyBarsKey = {
      ordersRef: sharedOrders.orders,
      dateKey: syncedDateKey,
      result: computed,
    };
    return computed;
  }, [orders, sharedOrders.orders, syncedDateKey]);

  const slotColors = isDark ? SLOT_COLORS_DARK : SLOT_COLORS_LIGHT;

  const totalSlotSpend = useMemo(
    () => insights.bySlot.reduce((sum, s) => sum + s.spend, 0),
    [insights.bySlot],
  );

  const paceBadge =
    insights.paceStatus === 'ON_TRACK'
      ? {
          label: 'On Track',
          bg: isDark ? 'rgba(34, 197, 94, 0.16)' : '#DCFCE7',
          fg: isDark ? '#4ADE80' : '#15803D',
        }
      : insights.paceStatus === 'OVER_PACE'
        ? {
            label: 'Over Pace',
            bg: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEE2E2',
            fg: isDark ? '#F87171' : '#B91C1C',
          }
        : {
            label: 'No Budget',
            bg: colors.elevated,
            fg: colors.textSecondary,
          };

  // 7-day Bar Chart geometry (Concept A: Dual-Line Severity)
  const barChartMax = useMemo(() => {
    const peakSpend = Math.max(0, ...dailyBars.map((d) => d.spend));
    return Math.max(100, peakSpend, insights.dailyAllowance, insights.avgDailySpend) * 1.18;
  }, [dailyBars, insights.dailyAllowance, insights.avgDailySpend]);

  const plotBottom = 112;
  const plotH = 92;
  const budgetBottomPx =
    insights.dailyAllowance > 0
      ? 20 + Math.min(1, insights.dailyAllowance / barChartMax) * plotH
      : null;
  const avgBottomPx =
    insights.avgDailySpend > 0
      ? 20 + Math.min(1, insights.avgDailySpend / barChartMax) * plotH
      : null;
  // Guard against right-edge pill overlap when avg is close to allowance (Under Pace state)
  const avgLabelOffsetY =
    budgetBottomPx !== null && avgBottomPx !== null && Math.abs(avgBottomPx - budgetBottomPx) < 18
      ? avgBottomPx >= budgetBottomPx
        ? 14
        : -14
      : 0;

  // Donut Chart geometry
  const donutSize = 108;
  const donutStroke = 12;
  const donutRadius = (donutSize - donutStroke) / 2;
  const donutCirc = 2 * Math.PI * donutRadius;

  const donutSegments = useMemo(() => {
    if (totalSlotSpend <= 0) return [];
    let cumulative = 0;
    const gap = 2.5;
    return insights.bySlot
      .filter((s) => s.spend > 0)
      .map((s) => {
        const share = s.spend / totalSlotSpend;
        const arcLen = Math.max(0, share * donutCirc - gap);
        const startDeg = cumulative * 360;
        const endDeg = (cumulative + share) * 360;
        const seg = {
          sessionId: s.sessionId,
          color: slotColors[s.sessionId],
          dashArray: `${arcLen} ${donutCirc}`,
          dashOffset: -cumulative * donutCirc,
          startDeg,
          endDeg,
        };
        cumulative += share;
        return seg;
      });
  }, [donutCirc, insights.bySlot, slotColors, totalSlotSpend]);

  const largestDonutInfo = useMemo(() => {
    if (donutSegments.length === 0) {
      return { targetAngle: 0, sessionId: null as MealSlotId | null, index: -1 };
    }
    let bestIdx = 0;
    let bestSpan = -1;
    for (let i = 0; i < donutSegments.length; i++) {
      const seg = donutSegments[i];
      const span = seg.endDeg - seg.startDeg;
      if (Number.isFinite(span) && span > bestSpan) {
        bestSpan = span;
        bestIdx = i;
      }
    }
    const best = donutSegments[bestIdx];
    const midDeg = (best.startDeg + best.endDeg) / 2;
    const targetAngle = Number.isFinite(midDeg) ? -midDeg : 0;
    return {
      targetAngle,
      sessionId: best.sessionId,
      index: bestIdx,
    };
  }, [donutSegments]);

  const largestDonutInfoRef = useRef(largestDonutInfo);
  largestDonutInfoRef.current = largestDonutInfo;

  const selectedDay = useMemo(
    () => dailyBars.find((d) => d.key === selectedDayKey) ?? null,
    [dailyBars, selectedDayKey],
  );

  // Runway summary compact tokens
  const runwayIsShort = runway.coversStay === false;
  const runwayDotColor =
    runway.runwayDays === null
      ? colors.textMuted
      : runwayIsShort
        ? '#EF4444'
        : '#22C55E';

  const runwayLine = useMemo(() => {
    if (runway.runwayDays === null) {
      return 'No spend data this month yet to forecast runway.';
    }
    const parts: string[] = [`Balance lasts ~${runway.runwayDays}d`];
    if (remainingStayDays > 0) {
      const diff = runway.runwayDays - remainingStayDays;
      if (diff < 0) parts.push(`${Math.abs(diff)}d short`);
      else if (diff > 0) parts.push(`+${diff}d buffer`);
      else parts.push(`covers ${remainingStayDays}d`);
    }
    if (runway.projectedSurplus !== null && remainingStayDays > 0) {
      const sign = runway.projectedSurplus >= 0 ? '+' : '-';
      const label = runway.projectedSurplus >= 0 ? 'buffer' : 'shortfall';
      parts.push(`${sign}₹${formatInr(Math.abs(runway.projectedSurplus))} ${label}`);
    }
    return parts.join(' · ');
  }, [remainingStayDays, runway.projectedSurplus, runway.runwayDays]);

  // (shared values declared above loadInsights)

  const onInsightsScroll = useAnimatedScrollHandler({
    onScroll: (ev) => {
      scrollY.value = ev.contentOffset.y;
    },
  });

  const insightsNativeScrollGesture = useMemo(() => Gesture.Native(), []);
  const { pullDistance, pullGesture } = useJellyPullToRefresh({
    scrollY,
    refreshing,
    onRefresh: useCallback(() => {
      void loadInsights(true);
    }, [loadInsights]),
    nativeScrollGesture: insightsNativeScrollGesture,
    maxPullPx: 92,
    thresholdPx: 62,
  });

  const selectBarByIndex = useCallback(
    (idx: number, toggleIfSame: boolean) => {
      const bar = dailyBars[idx];
      if (!bar) return;
      setSelectedDayKey((prev) => {
        if (toggleIfSame && prev === bar.key) return null;
        return bar.key;
      });
    },
    [dailyBars],
  );

  const handleBarPress = useCallback(
    (idx: number) => {
      hapticTap();
      selectBarByIndex(idx, true);
    },
    [selectBarByIndex],
  );

  const barChartWidthSV = useSharedValue(0);
  const isChartGestureActiveRef = useRef(false);
  const setChartGestureActive = useCallback((active: boolean) => {
    isChartGestureActiveRef.current = active;
  }, []);
  const handleBarChartLayout = useCallback(
    (w: number) => {
      if (w > 0) {
        barChartWidthSV.value = w;
        setBarChartWidth(w);
      }
    },
    [barChartWidthSV],
  );

  const barScrubGesture = useMemo(() => {
    return Gesture.Pan()
      .activeOffsetX([-8, 8])
      .failOffsetY([-12, 12])
      .onStart((e) => {
        'worklet';
        runOnJS(setChartGestureActive)(true);
        const w = barChartWidthSV.value;
        if (w <= 0) return;
        const idx = Math.max(0, Math.min(6, Math.floor((e.x / w) * 7)));
        scrubLastIdx.value = idx;
        runOnJS(selectBarByIndex)(idx, false);
        runOnJS(hapticScrubTick)();
      })
      .onUpdate((e) => {
        'worklet';
        const w = barChartWidthSV.value;
        if (w <= 0) return;
        const idx = Math.max(0, Math.min(6, Math.floor((e.x / w) * 7)));
        if (idx !== scrubLastIdx.value) {
          scrubLastIdx.value = idx;
          runOnJS(selectBarByIndex)(idx, false);
          runOnJS(hapticScrubTick)();
        }
      })
      .onFinalize(() => {
        'worklet';
        runOnJS(setChartGestureActive)(false);
      });
  }, [barChartWidthSV, scrubLastIdx, selectBarByIndex, setChartGestureActive]);

  const donutRanges = useMemo(
    () =>
      donutSegments.map((s) => ({
        sessionId: s.sessionId,
        startDeg: s.startDeg,
        endDeg: s.endDeg,
      })),
    [donutSegments],
  );

  useAnimatedReaction(
    () => donutAngle.value,
    (angle) => {
      if (donutRanges.length === 0) return;
      const norm = ((-angle % 360) + 360) % 360;
      let hitIdx = 0;
      for (let i = 0; i < donutRanges.length; i++) {
        if (norm >= donutRanges[i].startDeg && norm <= donutRanges[i].endDeg) {
          hitIdx = i;
          break;
        }
      }
      if (hitIdx !== donutLastSliceIdx.value) {
        donutLastSliceIdx.value = hitIdx;
        if (!isEntrySpinning.value) {
          runOnJS(setActiveDonutSlot)(donutRanges[hitIdx].sessionId);
        }
        if (donutUserSpinning.value) {
          if (!reduceMotion) {
            pointerKick.value = withSequence(
              withTiming(-18, { duration: 45, easing: Easing.out(Easing.quad) }),
              withSpring(0, { damping: 10, stiffness: 260, mass: 0.6 }),
            );
          }
          runOnJS(hapticScrubTick)();
        }
      }
    },
    [donutRanges, pointerKick, reduceMotion],
  );

  const donutSpinGesture = useMemo(() => {
    const center = donutSize / 2;
    return Gesture.Pan()
      .onBegin((e) => {
        'worklet';
        donutUserSpinning.value = true;
        runOnJS(setChartGestureActive)(true);
        donutPrevTouchAngle.value =
          Math.atan2(e.y - center, e.x - center) * (180 / Math.PI);
        donutAngularVel.value = 0;
        donutLastTime.value = Date.now();
      })
      .onUpdate((e) => {
        'worklet';
        const cur = Math.atan2(e.y - center, e.x - center) * (180 / Math.PI);
        let delta = cur - donutPrevTouchAngle.value;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        donutAngle.value += delta;
        const now = Date.now();
        const dt = Math.max(8, now - donutLastTime.value);
        donutAngularVel.value = (delta / dt) * 1000;
        donutPrevTouchAngle.value = cur;
        donutLastTime.value = now;
      })
      .onEnd((e) => {
        'worklet';
        if (reduceMotion) {
          donutUserSpinning.value = false;
          return;
        }
        const rx = e.x - center;
        const ry = e.y - center;
        const r2 = Math.max(rx * rx + ry * ry, 1);
        const omegaRad = (rx * e.velocityY - ry * e.velocityX) / r2;
        const omegaDegPerSec = omegaRad * (180 / Math.PI);
        const launchVel =
          Math.abs(omegaDegPerSec) > Math.abs(donutAngularVel.value) * 0.5
            ? omegaDegPerSec
            : donutAngularVel.value;
        donutAngle.value = withDecay(
          { velocity: launchVel, deceleration: 0.9978 },
          () => {
            donutUserSpinning.value = false;
            runOnJS(setChartGestureActive)(false);
          },
        );
      })
      .onFinalize(() => {
        'worklet';
        if (!donutUserSpinning.value) {
          runOnJS(setChartGestureActive)(false);
        }
      });
  }, [
    donutAngle,
    donutAngularVel,
    donutLastTime,
    donutPrevTouchAngle,
    donutSize,
    donutUserSpinning,
    reduceMotion,
    setChartGestureActive,
  ]);

  const donutSpinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${donutAngle.value}deg` }],
  }));

  const pointerStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${pointerKick.value}deg` }],
  }));

  const activeLegendIdx = useMemo(
    () => (activeDonutSlot ? insights.bySlot.findIndex((s) => s.sessionId === activeDonutSlot) : -1),
    [activeDonutSlot, insights.bySlot],
  );

  useEffect(() => {
    if (activeLegendIdx < 0) {
      pillOpacity.value = reduceMotion ? 0 : withTiming(0, { duration: 120 });
      return;
    }
    const targetY = activeLegendIdx * LEGEND_ROW_STEP;
    if (reduceMotion) {
      pillOpacity.value = 1;
      pillY.value = targetY;
      pillSlotIdx.value = activeLegendIdx;
    } else {
      pillOpacity.value = withTiming(1, { duration: 150 });
      pillY.value = withSpring(targetY, {
        damping: 20,
        stiffness: 260,
        mass: 0.65,
      });
      pillSlotIdx.value = withTiming(activeLegendIdx, { duration: 180 });
    }
  }, [activeLegendIdx, pillOpacity, pillSlotIdx, pillY, reduceMotion]);

  const legendPillStyle = useAnimatedStyle(() => {
    const bg = interpolateColor(
      pillSlotIdx.value,
      [0, 1, 2, 3],
      [
        'rgba(245, 158, 11, 0.14)',
        'rgba(59, 130, 246, 0.14)',
        'rgba(16, 185, 129, 0.14)',
        'rgba(139, 92, 246, 0.14)',
      ],
    );
    const border = interpolateColor(
      pillSlotIdx.value,
      [0, 1, 2, 3],
      [
        'rgba(245, 158, 11, 0.34)',
        'rgba(59, 130, 246, 0.34)',
        'rgba(16, 185, 129, 0.34)',
        'rgba(139, 92, 246, 0.34)',
      ],
    );
    return {
      opacity: pillOpacity.value,
      backgroundColor: bg,
      borderColor: border,
      transform: [{ translateY: pillY.value }],
    };
  });

  return (
    <View style={styles.container}>
      <AccentBarRefreshIndicator
        pullDistance={pullDistance}
        refreshing={refreshing || isBackgroundSyncing}
        topOffset={0}
      />
      <GestureDetector gesture={pullGesture}>
        <GestureDetector gesture={insightsNativeScrollGesture}>
        <Animated.ScrollView
          ref={insightsScrollRef}
          style={styles.container}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          onScroll={onInsightsScroll}
          scrollEventThrottle={16}
          bounces={false}
          overScrollMode="never"
        >
      <View style={{ gap: 14 }}>
      {loading ? (
        <View style={{ gap: 12 }}>
          <View style={styles.summaryRow}>
            <View style={[styles.summaryCard, { gap: 8 }]}>
              <View style={[styles.staticShellBar, { width: '52%', height: 11, borderRadius: 6 }]} />
              <View style={[styles.staticShellBar, { width: '76%', height: 24, borderRadius: 8 }]} />
              <View style={[styles.staticShellBar, { width: '44%', height: 11, borderRadius: 6 }]} />
            </View>
            <View style={[styles.summaryCard, { gap: 8 }]}>
              <View style={[styles.staticShellBar, { width: '52%', height: 11, borderRadius: 6 }]} />
              <View style={[styles.staticShellBar, { width: '76%', height: 24, borderRadius: 8 }]} />
              <View style={[styles.staticShellBar, { width: '44%', height: 11, borderRadius: 6 }]} />
            </View>
          </View>
          <View style={styles.cardOverflowClip}>
            <View style={[styles.cardBodyPadded, { gap: 12 }]}>
              <View style={[styles.staticShellBar, { width: '58%', height: 16, borderRadius: 7 }]} />
              <View style={[styles.staticShellBar, { width: '100%', height: 150, borderRadius: 12 }]} />
            </View>
          </View>
        </View>
      ) : insights.totalSuccessOrders === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="analytics-outline" size={40} color={colors.textMuted} />
          <Text style={styles.emptyTitle}>No Orders Yet</Text>
          <Text style={styles.emptySub}>
            Once you place a few successful orders, your weekly spend, budget pace, and top items
            will appear here. All calculations stay 100% on your device.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          {/* Top Summary Cards */}
          <JellyPullItem index={0} pullDistance={pullDistance} reduceMotion={reduceMotion} staggerMultiplier={0.24}>
            <View style={styles.summaryRow}>
            <View style={styles.summaryCard}>
              <Text style={styles.summaryLabel}>This Week</Text>
              <RollingNumber
                value={`₹${formatInr(insights.weekTotal)}`}
                lineHeight={26}
                rollOnMount={false}
                replayTrigger={refreshAnimNonce}
                duration={540}
                staggerMs={35}
                mountDelayMs={0}
                textStyle={styles.summaryValue}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                <RollingNumber
                  value={String(insights.weekOrderCount)}
                  lineHeight={15}
                  rollOnMount={false}
                  replayTrigger={refreshAnimNonce}
                  duration={420}
                  staggerMs={25}
                  mountDelayMs={70}
                  textStyle={[styles.summarySub, { marginTop: 0 }]}
                />
                <Text style={[styles.summarySub, { marginTop: 0 }]}>
                  {insights.weekOrderCount === 1 ? ' order' : ' orders'}
                </Text>
              </View>
            </View>
            <View style={styles.summaryCard}>
              <Text style={styles.summaryLabel}>This Month</Text>
              <RollingNumber
                value={`₹${formatInr(insights.monthTotal)}`}
                lineHeight={26}
                rollOnMount={false}
                replayTrigger={refreshAnimNonce}
                duration={540}
                staggerMs={35}
                mountDelayMs={0}
                textStyle={styles.summaryValue}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                <RollingNumber
                  value={String(insights.monthOrderCount)}
                  lineHeight={15}
                  rollOnMount={false}
                  replayTrigger={refreshAnimNonce}
                  duration={420}
                  staggerMs={25}
                  mountDelayMs={70}
                  textStyle={[styles.summarySub, { marginTop: 0 }]}
                />
                <Text style={[styles.summarySub, { marginTop: 0 }]}>
                  {insights.monthOrderCount === 1 ? ' order' : ' orders'}
                </Text>
              </View>
            </View>
            </View>
          </JellyPullItem>

          {/* Section 1: Daily Pace vs. Budget (7-Day Vertical Bar Chart + Flush Runway Strip) */}
          <JellyPullItem index={1} pullDistance={pullDistance} reduceMotion={reduceMotion} staggerMultiplier={0.24}>
            <View style={styles.cardOverflowClip}>
            <View style={styles.cardBodyPadded}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>Daily Pace vs. Budget</Text>
                <View style={[styles.badge, { backgroundColor: paceBadge.bg }]}>
                  <Text style={[styles.badgeText, { color: paceBadge.fg }]}>{paceBadge.label}</Text>
                </View>
              </View>

              <View style={styles.paceMetricsRow}>
                <View style={styles.paceColLeft}>
                  <Text style={styles.metricLabel}>Avg Daily Spend</Text>
                  <RollingNumber
                    value={`₹${formatInr(insights.avgDailySpend)}`}
                    lineHeight={22}
                    rollOnMount={false}
                    replayTrigger={refreshAnimNonce}
                    duration={420}
                    staggerMs={25}
                    mountDelayMs={70}
                    textStyle={styles.paceValue}
                    containerStyle={{ justifyContent: 'flex-start' }}
                  />
                </View>
                <View style={styles.paceColRight}>
                  <Text style={styles.metricLabel}>Daily Allowance</Text>
                  {insights.dailyAllowance > 0 ? (
                    <RollingNumber
                      value={`₹${formatInr(insights.dailyAllowance)}`}
                      lineHeight={22}
                      rollOnMount={false}
                      replayTrigger={refreshAnimNonce}
                      duration={420}
                      staggerMs={25}
                      mountDelayMs={70}
                      textStyle={styles.paceValue}
                      containerStyle={{ justifyContent: 'flex-end' }}
                    />
                  ) : (
                    <Text style={styles.paceValue}>—</Text>
                  )}
                </View>
              </View>

              {/* 7-Day Vertical Bar Chart (GPU scaleY staggered entry + horizontal scrub) */}
              <GestureDetector gesture={barScrubGesture}>
                <View
                  style={styles.barChartWrap}
                  onLayout={(ev) => handleBarChartLayout(ev.nativeEvent.layout.width)}
                >
                  <View style={[styles.barChartPlotArea, { paddingRight: 58 }]}>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.barBaseline,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(17,17,19,0.08)',
                        },
                      ]}
                    />
                    {budgetBottomPx !== null && barChartWidth > 0 && (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.budgetDashedLineWrap,
                          { bottom: budgetBottomPx },
                        ]}
                      >
                        <View style={styles.refLineRow}>
                          <Svg width={Math.max(40, barChartWidth - 54)} height={2}>
                            <Line
                              x1={0}
                              y1={1}
                              x2={Math.max(40, barChartWidth - 54)}
                              y2={1}
                              stroke={isDark ? 'rgba(245,245,247,0.34)' : 'rgba(17,17,19,0.28)'}
                              strokeWidth={1}
                              strokeDasharray="4,4"
                            />
                          </Svg>
                          <View
                            style={[
                              styles.refPill,
                              {
                                backgroundColor: colors.elevated,
                                borderColor: colors.border,
                              },
                            ]}
                          >
                            <Text style={[styles.refPillText, { color: colors.textSecondary }]}>
                              ₹{formatInr(insights.dailyAllowance)}
                            </Text>
                          </View>
                        </View>
                      </View>
                    )}

                    {avgBottomPx !== null && barChartWidth > 0 && (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.budgetDashedLineWrap,
                          { bottom: avgBottomPx, zIndex: 2 },
                        ]}
                      >
                        <View style={styles.refLineRow}>
                          <Svg width={Math.max(40, barChartWidth - 62)} height={2}>
                            <Line
                              x1={0}
                              y1={1}
                              x2={Math.max(40, barChartWidth - 62)}
                              y2={1}
                              stroke={isDark ? 'rgba(245,158,11,0.72)' : 'rgba(217,119,6,0.70)'}
                              strokeWidth={1.5}
                              strokeDasharray="2,3"
                            />
                          </Svg>
                          <View
                            style={[
                              styles.refPill,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(245,158,11,0.16)'
                                  : 'rgba(217,119,6,0.12)',
                                borderColor: isDark
                                  ? 'rgba(245,158,11,0.34)'
                                  : 'rgba(217,119,6,0.28)',
                                transform: [{ translateY: -avgLabelOffsetY }],
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.refPillText,
                                { color: isDark ? '#FBBF24' : '#B45309' },
                              ]}
                            >
                              Avg ₹{formatInr(insights.avgDailySpend)}
                            </Text>
                          </View>
                        </View>
                      </View>
                    )}

                    {dailyBars.map((bar, idx) => {
                      const rawH = bar.spend > 0 ? (bar.spend / barChartMax) * plotH : 3;
                      const h = Math.max(bar.spend > 0 ? 6 : 3, rawH);
                      const fillColor = getDailyBarSeverityColor(
                        bar.spend,
                        insights.dailyAllowance,
                        insights.avgDailySpend,
                        isDark,
                      );
                      const isSelected = selectedDayKey === bar.key;
                      return (
                        <DailyPaceBar
                          key={bar.key}
                          index={idx}
                          heightPx={h}
                          fillColor={fillColor}
                          spendLabel={bar.spend > 0 ? `₹${bar.spend}` : null}
                          dayLabel={bar.label}
                          isToday={bar.isToday}
                          isSelected={isSelected}
                          dimmed={Boolean(selectedDayKey && !isSelected)}
                          animEpoch={barsAnimEpoch}
                          reduceMotion={reduceMotion}
                          textColor={colors.text}
                          mutedColor={isDark ? '#9A9AA0' : '#5C5C63'}
                          accentColor={colors.accentFallbackHex}
                          accentSoft={colors.accentSoft}
                          onPress={handleBarPress}
                        />
                      );
                    })}
                  </View>
                </View>
              </GestureDetector>

              <View style={styles.chartMetaRow}>
                <Text style={styles.helperTextCompact}>
                  {selectedDay
                    ? `${selectedDay.fullLabel}: ₹${formatInr(selectedDay.spend)}${
                        insights.dailyAllowance > 0
                          ? selectedDay.spend > insights.dailyAllowance
                            ? ` (₹${formatInr(selectedDay.spend - insights.dailyAllowance)} over)`
                            : ` (₹${formatInr(insights.dailyAllowance - selectedDay.spend)} under)`
                          : ''
                      }`
                    : `Dashed ₹${formatInr(insights.dailyAllowance)} allowance • Dotted ₹${formatInr(insights.avgDailySpend)} avg. Tap a bar to inspect.`}
                </Text>
              </View>
            </View>

            {/* Flush Wallet-Style Bottom Footer Strip: Probable Balance Runway */}
            <View
              style={[
                styles.runwayFooterStrip,
                runway.runwayDays === null
                  ? styles.runwayFooterNeutral
                  : runwayIsShort
                    ? styles.runwayFooterOver
                    : styles.runwayFooterOk,
              ]}
            >
              <View style={[styles.runwayDot, { backgroundColor: runwayDotColor }]} />
              <Text
                style={[
                  styles.runwayFooterText,
                  runway.runwayDays === null
                    ? { color: colors.textSecondary }
                    : runwayIsShort
                      ? { color: isDark ? '#FCA5A5' : '#B91C1C' }
                      : { color: isDark ? '#86EFAC' : '#15803D' },
                ]}
                numberOfLines={2}
              >
                {runwayLine}
              </Text>
            </View>
            </View>
          </JellyPullItem>

          <Animated.View style={[{ gap: 14 }, lowerFoldFadeStyle]}>
              {/* Section 2: Spend by Meal Slot (Spinnable SVG Donut + Legend) */}
              <JellyPullItem index={2} pullDistance={pullDistance} reduceMotion={reduceMotion} staggerMultiplier={0.24}>
                <View style={styles.card}>
                <Text style={[styles.cardTitle, { marginBottom: 14 }]}>Spend by Meal Slot</Text>

                <View style={styles.donutRow}>
                  <GestureDetector gesture={donutSpinGesture}>
                    <View style={styles.donutWrap}>
                      <Animated.View style={[styles.donutTopMarker, pointerStyle]} pointerEvents="none">
                        <Svg width={14} height={11} viewBox="0 0 14 11">
                          <Path
                            d="M 2.2 1.2 L 11.8 1.2 Q 13 1.2 12.3 2.3 L 7.7 9.6 Q 7 10.7 6.3 9.6 L 1.7 2.3 Q 1 1.2 2.2 1.2 Z"
                            fill={colors.text}
                            stroke={colors.surface}
                            strokeWidth={1.2}
                            strokeLinejoin="round"
                          />
                        </Svg>
                      </Animated.View>
                      <Animated.View style={[styles.donutRotator, donutSpinStyle]}>
                        <Svg width={donutSize} height={donutSize}>
                          {/* Background track ring */}
                          <Circle
                            cx={donutSize / 2}
                            cy={donutSize / 2}
                            r={donutRadius}
                            stroke={isDark ? 'rgba(255,255,255,0.08)' : 'rgba(17,17,19,0.08)'}
                            strokeWidth={donutStroke}
                            fill="none"
                          />
                          {donutSegments.map((seg) => (
                            <Circle
                              key={seg.sessionId}
                              cx={donutSize / 2}
                              cy={donutSize / 2}
                              r={donutRadius}
                              stroke={seg.color}
                              strokeWidth={donutStroke}
                              fill="none"
                              strokeDasharray={seg.dashArray}
                              strokeDashoffset={seg.dashOffset}
                              strokeLinecap="butt"
                              transform={`rotate(-90 ${donutSize / 2} ${donutSize / 2})`}
                            />
                          ))}
                        </Svg>
                      </Animated.View>
                      <View style={styles.donutCenterLabel} pointerEvents="none">
                        <RollingNumber
                          value={`₹${formatInr(totalSlotSpend)}`}
                          lineHeight={19}
                          rollOnMount={false}
                          replayTrigger={refreshAnimNonce}
                          duration={540}
                          staggerMs={35}
                          mountDelayMs={0}
                          haptic
                          suppressHapticRef={isChartGestureActiveRef}
                          textStyle={styles.donutCenterTotal}
                        />
                        <Text style={styles.donutCenterSub}>total</Text>
                      </View>
                    </View>
                  </GestureDetector>

                  <View style={styles.legendCol}>
                    <Animated.View
                      pointerEvents="none"
                      style={[styles.legendSlidingPill, legendPillStyle]}
                    />
                    {insights.bySlot.map((slot, idx) => {
                      const pct =
                        totalSlotSpend > 0 ? Math.round((slot.spend / totalSlotSpend) * 100) : 0;
                      return (
                        <View key={slot.sessionId} style={styles.legendRow}>
                          <View
                            style={[
                              styles.legendDot,
                              { backgroundColor: slotColors[slot.sessionId] },
                            ]}
                          />
                          <Text style={styles.legendName} numberOfLines={1}>
                            {slot.label}
                          </Text>
                          <RollingNumber
                            value={`${pct}%`}
                            lineHeight={16}
                            rollOnMount
                            replayTrigger={refreshAnimNonce}
                            duration={320}
                            staggerMs={18}
                            mountDelayMs={120 + idx * 30}
                            textStyle={styles.legendPct}
                            containerStyle={{ minWidth: 30, justifyContent: 'flex-end', flexShrink: 0 }}
                          />
                          <RollingNumber
                            value={`₹${formatInr(slot.spend)}`}
                            lineHeight={17}
                            rollOnMount
                            replayTrigger={refreshAnimNonce}
                            duration={320}
                            staggerMs={18}
                            mountDelayMs={120 + idx * 30}
                            textStyle={styles.legendAmount}
                            containerStyle={{ minWidth: 46, justifyContent: 'flex-end', flexShrink: 0 }}
                          />
                        </View>
                      );
                    })}
                  </View>
                </View>
                </View>
              </JellyPullItem>

              {/* Section 3: Top 5 Most-Ordered Items (Pure Ranked Leaderboard, No Bars) */}
              <JellyPullItem index={3} pullDistance={pullDistance} reduceMotion={reduceMotion} staggerMultiplier={0.24}>
                <View style={styles.card}>
                <View style={[styles.cardHeaderRow, { marginBottom: 8 }]}>
                  <Text style={styles.cardTitle}>Top 5 Most-Ordered Items</Text>
                  {loadingItems && (
                    <ActivityIndicator size="small" color={colors.accentFallbackHex} />
                  )}
                </View>

                {insights.topItems.length === 0 ? (
                  <Text style={styles.helperTextCompact}>
                    {loadingItems
                      ? 'Loading item breakdowns from recent orders…'
                      : 'Item-level breakdowns were not available for your recent orders.'}
                  </Text>
                ) : (
                  insights.topItems.map((it, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === insights.topItems.length - 1;
                    return (
                      <View
                        key={it.name}
                        style={[
                          styles.leaderRow,
                          !isLast && styles.leaderRowDivider,
                        ]}
                      >
                        <View
                          style={[
                            styles.rankBadge,
                            isFirst ? styles.rankBadgeFirst : styles.rankBadgeRest,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rankBadgeText,
                              isFirst ? styles.rankBadgeTextFirst : styles.rankBadgeTextRest,
                            ]}
                          >
                            {idx + 1}
                          </Text>
                        </View>

                        <Text style={styles.leaderItemName} numberOfLines={1}>
                          {toDisplayTitleCase(it.name)}
                        </Text>

                        <View style={styles.qtyPill}>
                          <RollingNumber
                            value={`${it.quantity}×`}
                            lineHeight={15}
                            rollOnMount
                            duration={320}
                            staggerMs={18}
                            mountDelayMs={120 + idx * 30}
                            textStyle={styles.qtyPillText}
                          />
                        </View>

                        <RollingNumber
                          value={`₹${formatInr(it.spend)}`}
                          lineHeight={18}
                          rollOnMount={false}
                          duration={320}
                          staggerMs={18}
                          mountDelayMs={120 + idx * 30}
                          textStyle={styles.leaderSpend}
                          containerStyle={{ minWidth: 56, justifyContent: 'flex-end', flexShrink: 0 }}
                        />
                      </View>
                    );
                  })
                )}
                </View>
              </JellyPullItem>

              {/* Subtle Bottom Privacy Footer */}
              <Text style={styles.footerPrivacyNote}>
                Computed 100% locally from {insights.totalSuccessOrders}{' '}
                {insights.totalSuccessOrders === 1 ? 'order' : 'orders'} • Zero tracking
              </Text>
            </Animated.View>
        </View>
      )}
      </View>
        </Animated.ScrollView>
        </GestureDetector>
      </GestureDetector>
    </View>
  );
}

const createStyles = (isDark: boolean, isAmoled: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    content: {
      padding: 16,
      paddingBottom: 48,
      gap: 12,
    },
    centerBox: {
      paddingVertical: 64,
      alignItems: 'center',
      gap: 12,
    },
    summaryRow: {
      flexDirection: 'row',
      gap: 12,
    },
    summaryCard: {
      flex: 1,
      alignItems: 'flex-start',
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 15,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    staticShellBar: {
      backgroundColor: colors.elevated,
    },
    summaryLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    summaryValue: {
      fontSize: 25,
      fontWeight: '800',
      color: colors.text,
      marginTop: 5,
      letterSpacing: -0.4,
      fontVariant: ['tabular-nums'],
    },
    summarySub: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 3,
      fontVariant: ['tabular-nums'],
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    cardOverflowClip: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    cardBodyPadded: {
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 12,
    },
    cardHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      marginBottom: 12,
    },
    cardTitle: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.text,
    },
    badge: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 999,
    },
    badgeText: {
      fontSize: 11,
      fontWeight: '700',
    },
    paceMetricsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 10,
    },
    paceColLeft: {
      alignItems: 'flex-start',
    },
    paceColRight: {
      alignItems: 'flex-end',
    },
    metricLabel: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
    },
    paceValue: {
      fontSize: 19,
      fontWeight: '800',
      color: colors.text,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    barChartWrap: {
      position: 'relative',
      width: '100%',
      height: 142,
      marginTop: 4,
    },
    barChartPlotArea: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      position: 'relative',
    },
    barBaseline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 20,
      height: 1,
    },
    budgetDashedLineWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: 18,
      marginBottom: -8,
      justifyContent: 'center',
      zIndex: 1,
    },
    refLineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    refPill: {
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      marginLeft: 4,
    },
    refPillText: {
      fontSize: 9.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    chartMetaRow: {
      marginTop: 4,
    },
    helperTextCompact: {
      fontSize: 11,
      color: colors.textMuted,
      lineHeight: 16,
    },

    // Flush Wallet-Style Runway Strip
    runwayFooterStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    runwayFooterOk: {
      backgroundColor: isDark
        ? 'rgba(34, 197, 94, 0.10)'
        : 'rgba(22, 163, 74, 0.08)',
    },
    runwayFooterOver: {
      backgroundColor: isDark
        ? 'rgba(239, 68, 68, 0.11)'
        : 'rgba(220, 38, 38, 0.07)',
    },
    runwayFooterNeutral: {
      backgroundColor: isAmoled ? '#141416' : colors.elevated,
    },
    runwayDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      flexShrink: 0,
    },
    runwayFooterText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },

    // Minimal Donut + Legend
    donutRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    donutWrap: {
      width: 108,
      height: 108,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      flexShrink: 0,
    },
    donutRotator: {
      width: 108,
      height: 108,
      alignItems: 'center',
      justifyContent: 'center',
    },
    donutTopMarker: {
      position: 'absolute',
      top: -7,
      width: 14,
      height: 11,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 4,
    },
    donutCenterLabel: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
    },
    donutCenterTotal: {
      fontSize: 14.5,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    donutCenterSub: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.textMuted,
      marginTop: 1,
    },
    legendCol: {
      flex: 1,
      minWidth: 0,
      gap: LEGEND_ROW_GAP,
      position: 'relative',
    },
    legendSlidingPill: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: LEGEND_ROW_HEIGHT,
      borderRadius: 12,
      borderWidth: 1,
    },
    legendRow: {
      height: LEGEND_ROW_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      borderRadius: 12,
    },
    legendDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      flexShrink: 0,
    },
    legendName: {
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text,
    },
    legendPct: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    legendAmount: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },

    // Top 5 Pure Leaderboard
    leaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      gap: 10,
    },
    leaderRowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.divider,
    },
    rankBadge: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    rankBadgeFirst: {
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    rankBadgeRest: {
      backgroundColor: colors.elevated,
    },
    rankBadgeText: {
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    rankBadgeTextFirst: {
      color: colors.accent,
    },
    rankBadgeTextRest: {
      color: colors.textSecondary,
    },
    leaderItemName: {
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      fontSize: 14,
      fontWeight: '600',
      color: colors.text,
    },
    qtyPill: {
      backgroundColor: colors.elevated,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      flexShrink: 0,
    },
    qtyPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    leaderSpend: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },

    footerPrivacyNote: {
      fontSize: 11,
      color: colors.textMuted,
      textAlign: 'center',
      marginTop: 6,
    },
    emptyCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 28,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
      marginTop: 24,
      gap: 10,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    emptySub: {
      fontSize: 13,
      color: colors.textSecondary,
      textAlign: 'center',
      lineHeight: 19,
    },
  });
