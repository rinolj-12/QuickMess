import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  InteractionManager,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  AccentBarRefreshIndicator,
  JellyPullItem,
  useJellyPullToRefresh,
} from '../components/JellyPullToRefresh';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import * as Brightness from 'expo-brightness';
import { Ionicons } from '@expo/vector-icons';
import { api, getBrightnessPref, getSession } from '../utils/api';
import { ordersStore } from '../utils/ordersStore';
import { isActiveOrder, isOrderFromTodayIST, isSuccessOrderStatus, isUnredeemedOrderStatus } from '../utils/orderUtils';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { inferMealSlot, parseOrderDate } from '../utils/insights';
import { groupOrdersByDate, type OrderDateSection } from '../utils/orderGrouping';
import Reanimated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { hapticLight, hapticMedium, hapticTap } from '../utils/haptics';
import { getSyncedUtcDate } from '../utils/api';
import { QrPassModal } from '../components/QrPassModal';
import { AnimatedModalShell } from '../components/AnimatedModalShell';
import { useThemedDialog } from '../components/ThemedDialogProvider';
import { ShimmerSkeleton } from '../components/ShimmerSkeleton';
import { useReduceMotion, useVisualEffects } from '../utils/motionPrefs';
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { ScalePressable } from '../components/ScalePressable';

const FerrisAnimatedFlatList = Reanimated.createAnimatedComponent(
  FlatList,
) as unknown as typeof FlatList;

interface CellLayoutContextValue {
  cellY: SharedValue<number>;
  cellH: SharedValue<number>;
  cellIndex: SharedValue<number>;
}

const CellLayoutContext = React.createContext<CellLayoutContextValue | null>(null);

const FerrisCellRenderer = React.memo(function FerrisCellRenderer({
  children,
  onLayout,
  index,
  ...props
}: any) {
  const cellY = useSharedValue(-1);
  const cellH = useSharedValue(0);
  const cellIndex = useSharedValue(-1);
  const ctxValue = useMemo(() => ({ cellY, cellH, cellIndex }), [cellY, cellH, cellIndex]);

  return (
    <CellLayoutContext.Provider value={ctxValue}>
      <View
        {...props}
        onLayout={(ev) => {
          const { y, height } = ev.nativeEvent.layout;
          cellY.value = y;
          cellH.value = height;
          cellIndex.value = typeof index === 'number' ? index : -1;
          onLayout?.(ev);
        }}
      >
        {children}
      </View>
    </CellLayoutContext.Provider>
  );
});

const ESTIMATED_ORDER_CARD_HEIGHT = 112;

const FerrisOrderCard = React.memo(function FerrisOrderCard({
  index,
  scrollYVal,
  viewportHeightVal,
  ferrisEnabledVal,
  reduceMotion,
  estimatedHeight = ESTIMATED_ORDER_CARD_HEIGHT,
  children,
}: {
  index: number;
  scrollYVal: SharedValue<number>;
  viewportHeightVal: SharedValue<number>;
  ferrisEnabledVal: SharedValue<boolean>;
  reduceMotion: boolean;
  estimatedHeight?: number;
  children: React.ReactNode;
}) {
  const cellLayout = useContext(CellLayoutContext);
  const ferrisStyle = useAnimatedStyle(() => {
    const flatListH = viewportHeightVal.value;
    if (reduceMotion || !ferrisEnabledVal.value || flatListH <= 0) {
      return { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] };
    }
    const hasMeasuredCell =
      cellLayout &&
      cellLayout.cellY.value >= 0 &&
      cellLayout.cellIndex.value === index;
    const exactCardH =
      hasMeasuredCell && cellLayout.cellH.value > 12
        ? cellLayout.cellH.value - 10
        : estimatedHeight;
    const cellY = hasMeasuredCell
      ? cellLayout.cellY.value
      : 10 + index * (estimatedHeight + 10);
    const scrollY = scrollYVal.value;
    if (cellY + exactCardH < scrollY - 40 || cellY > scrollY + flatListH + 40) {
      return { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] };
    }
    const cardCenterY = cellY + exactCardH * 0.5 - scrollY;
    const visibleTop = 10;
    const visibleBottom = Math.max(visibleTop + 120, flatListH - 16);
    const viewCenter = (visibleTop + visibleBottom) * 0.5;
    const halfSpan = Math.max(120, (visibleBottom - visibleTop) * 0.5);
    const norm = Math.min(1, Math.abs(cardCenterY - viewCenter) / halfSpan);
    if (norm <= 0.65) {
      return { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] };
    }
    const edge = (norm - 0.65) / 0.35;
    const scale = interpolate(edge, [0, 1], [1, 0.90], Extrapolation.CLAMP);
    const opacity = interpolate(edge, [0, 1], [1, 0.72], Extrapolation.CLAMP);
    const ty = (cardCenterY < viewCenter ? -1 : 1) * edge * edge * 5;
    return {
      opacity,
      transform: [{ scale }, { translateY: ty }],
    };
  });

  return <Reanimated.View style={ferrisStyle}>{children}</Reanimated.View>;
});

const MAX_ITEM_SUMMARY_HYDRATIONS = 45;

interface HistoryOrderItem {
  orderId: string;
  sname: string;
  date: string;
  time: string;
  total: number;
  status: string;
  cancelStatus: string;
  [key: string]: unknown;
}

type OrdersTab = 'active' | 'history';

function formatInr(amount: number): string {
  const rounded = Math.round(amount);
  return rounded.toLocaleString('en-IN');
}

function formatSlotAndTime(sname: string, time?: string): string {
  const slot = toDisplayTitleCase(sname || 'Order') || 'Order';
  const cleanTime = (time || '').trim();
  if (!cleanTime) return slot;
  const normalizedTime = cleanTime
    .replace(/\bAM\b/i, 'am')
    .replace(/\bPM\b/i, 'pm');
  return `${slot} · ${normalizedTime}`;
}

function shortOrderFallback(orderId: string): string {
  const clean = (orderId || '').trim();
  if (!clean) return 'Order items';
  return clean.length > 8 ? `Order #${clean.slice(-6)}` : `Order #${clean}`;
}

function buildItemSummary(rawItems: unknown): string | null {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return null;
  const parts: string[] = [];
  for (const d of rawItems) {
    const obj = d as Record<string, unknown>;
    const rawName = String(obj.itmdes || obj.name || '').trim();
    if (!rawName) continue;
    const qty = Number(obj.pqty ?? obj.qty ?? 1);
    const safeQty = Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1;
    parts.push(`${safeQty}× ${toDisplayTitleCase(rawName)}`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

function getHistoryStatusLabel(
  order: HistoryOrderItem,
  now: Date = getSyncedUtcDate(),
): {
  label: string;
  tone: 'neutral' | 'mutedGreen' | 'mutedRed';
} {
  const c = (order.cancelStatus || '').trim().toLowerCase();
  if (c === 'cancelled' || c === 'canceled' || c === 'y') {
    return { label: 'Cancelled', tone: 'mutedRed' };
  }
  const s = (order.status || '').trim().toLowerCase();
  if (s === 'open' || s === 'failed') {
    return { label: 'Failed', tone: 'mutedRed' };
  }
  if (s === 'refunded') {
    return { label: 'Refunded', tone: 'neutral' };
  }
  if (isUnredeemedOrderStatus(order) && !isOrderFromTodayIST(order, now)) {
    return { label: 'Expired', tone: 'neutral' };
  }
  if (s === 'delivered' || s === 'completed' || s === 'success' || s === 'paid') {
    return { label: 'Delivered', tone: 'mutedGreen' };
  }
  return {
    label: toDisplayTitleCase(order.status || 'Past') || 'Past',
    tone: 'neutral',
  };
}

interface ActiveTicketCardProps {
  item: HistoryOrderItem;
  summaryText: string;
  isDark: boolean;
  colors: AppThemeColors;
  styles: ReturnType<typeof createStyles>;
  loadingDetails: boolean;
  loadingQr: boolean;
  isPagerScrollingVal: SharedValue<boolean>;
  isActiveTabFocusedVal: SharedValue<boolean>;
  isScreenReadyVal: SharedValue<boolean>;
  onShowDetails: (orderId: string) => void;
  onShowQr: (orderId: string) => void;
}

const TICKET_CORNER_R = 22;
const TICKET_NOTCH_R = 15;

function buildNotchedTicketPath(w: number, h: number, notchY: number): string {
  const s = 0.75;
  const left = s;
  const right = w - s;
  const top = s;
  const bottom = h - s;
  const r = Math.min(TICKET_CORNER_R, w / 4, h / 4);
  const clampedNotchY = Math.max(top + r + TICKET_NOTCH_R, Math.min(bottom - r - TICKET_NOTCH_R, notchY));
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

const JellySettleCard = React.memo(function JellySettleCard({
  index,
  wave,
  reduceMotion,
  children,
}: {
  index: number;
  wave: number;
  reduceMotion: boolean;
  children: React.ReactNode;
}) {
  const settleY = useSharedValue(0);
  useEffect(() => {
    if (wave <= 0 || reduceMotion) {
      settleY.value = 0;
      return;
    }
    settleY.value = withDelay(
      Math.min(index, 8) * 35,
      withSequence(
        withTiming(15, { duration: 120 }),
        withSpring(0, { damping: 11, stiffness: 170, mass: 0.8 }),
      ),
    );
  }, [index, reduceMotion, settleY, wave]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: settleY.value }],
  }));

  return <Reanimated.View style={animStyle}>{children}</Reanimated.View>;
});

const ActiveTicketCard = React.memo(function ActiveTicketCard({
  item,
  summaryText,
  isDark,
  colors,
  styles,
  loadingDetails,
  loadingQr,
  isPagerScrollingVal,
  isActiveTabFocusedVal,
  isScreenReadyVal,
  onShowDetails,
  onShowQr,
}: ActiveTicketCardProps) {
  const [cardSize, setCardSize] = useState({ w: 0, h: 0 });
  const [topHeight, setTopHeight] = useState(0);
  const dashColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(17, 17, 19, 0.14)';
  const strokeColor = isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(17, 17, 19, 0.12)';
  const glowGradId = `ticketGlow-${item.orderId || 'default'}`;
  const sheenGradId = `ticketSheen-${item.orderId || 'default'}`;
  const notchY = topHeight > 0 ? topHeight + 30 : cardSize.h * 0.56;
  const ticketPath =
    cardSize.w > 0 && cardSize.h > 0
      ? buildNotchedTicketPath(cardSize.w, cardSize.h, notchY)
      : '';

  const reduceMotion = useReduceMotion();
  const sheenProgress = useSharedValue(0);
  const cardWidthVal = useSharedValue(0);

  useEffect(() => {
    cardWidthVal.value = cardSize.w;
  }, [cardSize.w, cardWidthVal]);

  useAnimatedReaction(
    () =>
      !reduceMotion &&
      cardWidthVal.value > 0 &&
      isScreenReadyVal.value &&
      isActiveTabFocusedVal.value &&
      !isPagerScrollingVal.value,
    (shouldRun, prevShouldRun) => {
      if (shouldRun && !prevShouldRun) {
        sheenProgress.value = withRepeat(
          withSequence(
            withTiming(0, { duration: 0 }),
            withDelay(
              2800,
              withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.cubic) }),
            ),
          ),
          -1,
          false,
        );
      } else if (!shouldRun && prevShouldRun) {
        cancelAnimation(sheenProgress);
        sheenProgress.value = 0;
      }
    },
    [reduceMotion],
  );

  const sheenOverlayStyle = useAnimatedStyle(() => {
    const w = cardWidthVal.value;
    if (w <= 0 || !isScreenReadyVal.value || !isActiveTabFocusedVal.value || isPagerScrollingVal.value) {
      return { opacity: 0, transform: [{ translateX: -120 }] };
    }
    const tx = -120 + sheenProgress.value * (w + 240);
    const op = interpolate(
      sheenProgress.value,
      [0, 0.12, 0.88, 1],
      [0, 1, 1, 0],
      Extrapolation.CLAMP,
    );
    return {
      opacity: op,
      transform: [{ translateX: tx }],
    };
  });

  return (
    <Pressable
      renderToHardwareTextureAndroid
      onPress={() => onShowDetails(item.orderId)}
      disabled={loadingDetails}
      onLayout={(ev) => {
        const { width, height } = ev.nativeEvent.layout;
        if (Math.abs(width - cardSize.w) > 0.5 || Math.abs(height - cardSize.h) > 0.5) {
          setCardSize({ w: width, h: height });
        }
      }}
      style={({ pressed }) => [
        styles.ticketCard,
        cardSize.w === 0 && styles.ticketCardFallback,
        pressed && styles.cardPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`View details for ${summaryText}`}
    >
      {ticketPath.length > 0 && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none" renderToHardwareTextureAndroid>
          <Svg width={cardSize.w} height={cardSize.h} viewBox={`0 0 ${cardSize.w} ${cardSize.h}`}>
            <Defs>
              <LinearGradient id={glowGradId} x1="0" y1="0" x2="0" y2="1">
                <Stop
                  offset="0%"
                  stopColor="#FFFFFF"
                  stopOpacity={isDark ? '0.09' : '0.45'}
                />
                <Stop
                  offset="30%"
                  stopColor="#FFFFFF"
                  stopOpacity={isDark ? '0.015' : '0.08'}
                />
                <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Path d={ticketPath} fill={colors.surface} />
            <Path d={ticketPath} fill={`url(#${glowGradId})`} />
            <Path
              d={ticketPath}
              fill="none"
              stroke={strokeColor}
              strokeWidth={1.2}
            />
          </Svg>

          {!reduceMotion && (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { borderRadius: TICKET_CORNER_R, overflow: 'hidden' },
              ]}
            >
              <Reanimated.View
                renderToHardwareTextureAndroid
                style={[
                  { position: 'absolute', top: 0, bottom: 0, left: 0, width: 110 },
                  sheenOverlayStyle,
                ]}
              >
                <Svg width={110} height={cardSize.h} viewBox={`0 0 110 ${cardSize.h}`}>
                  <Defs>
                    <LinearGradient id={sheenGradId} x1="0" y1="0" x2="1" y2="0">
                      <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                      <Stop offset="50%" stopColor="#FFFFFF" stopOpacity={isDark ? '0.14' : '0.28'} />
                      <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                    </LinearGradient>
                  </Defs>
                  <Rect x={0} y={0} width={110} height={cardSize.h} fill={`url(#${sheenGradId})`} />
                </Svg>
              </Reanimated.View>
            </View>
          )}
        </View>
      )}

      <View
        onLayout={(ev) => {
          const h = ev.nativeEvent.layout.height;
          if (h > 0 && Math.abs(h - topHeight) > 0.5) {
            setTopHeight(h);
          }
        }}
      >
        <View style={styles.ticketTopRow}>
          <Text style={styles.ticketSlotTime} numberOfLines={1}>
            {formatSlotAndTime(item.sname, item.time)}
          </Text>
          <View style={styles.activeStatusPill}>
            <Text style={styles.activeStatusPillText}>Success</Text>
          </View>
        </View>

        <Text style={styles.ticketSummary} numberOfLines={2}>
          {summaryText}
        </Text>
      </View>

      <View style={styles.ticketPerfRow} pointerEvents="none">
        <View style={styles.ticketDashWrap}>
          <Svg width="100%" height={2} viewBox="0 0 320 2" preserveAspectRatio="none">
            <Line
              x1="0"
              y1="1"
              x2="320"
              y2="1"
              stroke={dashColor}
              strokeWidth="1.5"
              strokeDasharray="5,5"
              strokeLinecap="round"
            />
          </Svg>
        </View>
      </View>

      <View style={styles.ticketActionBar}>
        <ScalePressable
          haptic="none"
          style={styles.showQrPrimaryBtn}
          onPress={(e) => {
            e.stopPropagation();
            hapticTap();
            onShowQr(item.orderId);
          }}
          disabled={loadingQr}
          accessibilityLabel="Show QR Code"
        >
          {loadingQr ? (
            <ActivityIndicator color={colors.onAccent} size="small" />
          ) : (
            <>
              <Ionicons name="qr-code-outline" size={16} color={colors.onAccent} />
              <Text style={styles.showQrPrimaryText}>Show QR</Text>
            </>
          )}
        </ScalePressable>
      </View>

      {loadingDetails && (
        <View style={styles.cardLoadingOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.accentFallbackHex} />
        </View>
      )}
    </Pressable>
  );
});

const TIMELINE_SLOT_COLORS: Record<string, string> = {
  '1': '#F59E0B',
  '2': '#3B82F6',
  '3': '#8B5CF6',
  '4': '#10B981',
};

interface HistoryCompactCardProps {
  item: HistoryOrderItem;
  summaryText: string;
  colors: AppThemeColors;
  styles: ReturnType<typeof createStyles>;
  loadingDetails: boolean;
  onShowDetails: (orderId: string) => void;
}

const HistoryCompactCard = React.memo(function HistoryCompactCard({
  item,
  summaryText,
  colors,
  styles,
  loadingDetails,
  onShowDetails,
}: HistoryCompactCardProps) {
  const statusMeta = getHistoryStatusLabel(item);
  const priceLabel = `₹${formatInr(Number(item.total) || 0)}`;

  return (
    <ScalePressable
      onPress={() => onShowDetails(item.orderId)}
      disabled={loadingDetails}
      pressedScale={0.975}
      haptic="light"
      style={styles.historyCard}
      accessibilityRole="button"
      accessibilityLabel={`View details for ${summaryText}`}
    >
      <View style={styles.historyCardBody}>
        <View style={styles.historyMetaCol}>
          <Text style={styles.historySlotTime} numberOfLines={1}>
            {formatSlotAndTime(item.sname, item.time)}
          </Text>
          <Text style={styles.historySummary} numberOfLines={2}>
            {summaryText}
          </Text>
        </View>

        <View style={styles.historyRightCol}>
          <Text style={styles.historyPriceText}>{priceLabel}</Text>
        </View>
      </View>

      <View
        style={[
          styles.historyStatusStrip,
          statusMeta.tone === 'mutedGreen'
            ? styles.historyStripGreen
            : statusMeta.tone === 'mutedRed'
              ? styles.historyStripRed
              : styles.historyStripNeutral,
        ]}
      >
        <View
          style={[
            styles.historyStatusDot,
            statusMeta.tone === 'mutedGreen'
              ? styles.historyDotGreen
              : statusMeta.tone === 'mutedRed'
                ? styles.historyDotRed
                : styles.historyDotNeutral,
          ]}
        />
        <Text
          style={[
            styles.historyBadgeText,
            statusMeta.tone === 'mutedGreen'
              ? styles.historyBadgeTextGreen
              : statusMeta.tone === 'mutedRed'
                ? styles.historyBadgeTextRed
                : styles.historyBadgeTextNeutral,
          ]}
        >
          {statusMeta.label}
        </Text>
      </View>

      {loadingDetails && (
        <View style={styles.cardLoadingOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.accentFallbackHex} />
        </View>
      )}
    </ScalePressable>
  );
});

export default function HistoryScreen() {
  const { isDark, isAmoled, colors } = useAppTheme();
  const styles = useMemo(() => createStyles(isDark, isAmoled, colors), [isDark, isAmoled, colors]);
  const router = useRouter();
  const { showDialog } = useThemedDialog();
  const params = useLocalSearchParams<{ openLatestQr?: string; forceRefresh?: string }>();
  const autoOpenedLatestQrRef = useRef(false);
  const autoSelectedTabRef = useRef(false);
  const warmedQrIdsRef = useRef<Set<string>>(new Set());
  const hydratedItemIdsRef = useRef<Set<string>>(new Set());

  const initialSnapshot = useMemo(() => ordersStore.getSnapshot(), []);
  const [orders, setOrders] = useState<HistoryOrderItem[]>(() =>
    initialSnapshot.loaded ? (initialSnapshot.orders as HistoryOrderItem[]) : [],
  );
  const [itemSummaries, setItemSummaries] = useState<Record<string, string>>({});
  const [siblingTabMounted, setSiblingTabMounted] = useState(false);
  const navigation = useNavigation();
  const isScreenReadyVal = useSharedValue(false);
  const reduceMotion = useReduceMotion();
  const visualEffects = useVisualEffects();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const viewportHeightVal = useSharedValue(Math.max(520, (windowHeight || 780) - 160));
  const activeFerrisEnabledVal = useSharedValue(true);
  const historyFerrisEnabledVal = useSharedValue(true);
  const [activeTab, setActiveTab] = useState<OrdersTab>(() => {
    if (initialSnapshot.loaded && initialSnapshot.orders.length > 0) {
      const syncedNow = getSyncedUtcDate();
      return (initialSnapshot.orders as HistoryOrderItem[]).some((o) => isActiveOrder(o, syncedNow))
        ? 'active'
        : 'history';
    }
    return 'active';
  });
  const [segmentTrackWidth, setSegmentTrackWidth] = useState(0);
  const [measuredPagerWidth, setMeasuredPagerWidth] = useState(0);
  const pagerWidth = measuredPagerWidth > 0 ? measuredPagerWidth : windowWidth;
  const pagerRef = useRef<any>(null);
  const scrollX = useSharedValue(0);
  const isPagerScrolling = useSharedValue(false);
  const isActiveTabFocused = useSharedValue(true);
  const activeScrollY = useSharedValue(0);
  const historyScrollY = useSharedValue(0);
  const onRefreshRef = useRef<() => void>(() => {});
  const isUserDraggingPagerRef = useRef(false);

  const onActiveListScroll = useAnimatedScrollHandler({
    onScroll: (ev) => {
      activeScrollY.value = ev.contentOffset.y;
    },
  });

  const onHistoryListScroll = useAnimatedScrollHandler({
    onScroll: (ev) => {
      historyScrollY.value = ev.contentOffset.y;
    },
  });

  const segThumbWidth = segmentTrackWidth > 0 ? Math.max(0, segmentTrackWidth - 8) / 2 : 0;
  const segThumbStyle = useAnimatedStyle(() => {
    const progress = pagerWidth > 0 ? Math.max(0, Math.min(1, scrollX.value / pagerWidth)) : 0;
    return {
      transform: [{ translateX: progress * segThumbWidth }],
    };
  });

  const activeSegTextStyle = useAnimatedStyle(() => {
    const progress = pagerWidth > 0 ? Math.max(0, Math.min(1, scrollX.value / pagerWidth)) : 0;
    return {
      color: interpolateColor(progress, [0, 1], [colors.onAccent, colors.textSecondary]),
    };
  });

  const historySegTextStyle = useAnimatedStyle(() => {
    const progress = pagerWidth > 0 ? Math.max(0, Math.min(1, scrollX.value / pagerWidth)) : 0;
    return {
      color: interpolateColor(progress, [0, 1], [colors.textSecondary, colors.onAccent]),
    };
  });

  const activeListRef = useRef<FlatList<any> | null>(null);
  const historyListRef = useRef<FlatList<any> | null>(null);
  const appStateRef = useRef(AppState.currentState);

  const handlePagerTabSync = useCallback((nextTab: OrdersTab) => {
    setActiveTab((prev) => {
      if (prev !== nextTab) {
        hapticLight();
        return nextTab;
      }
      return prev;
    });
  }, []);

  const onPagerScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      isPagerScrolling.value = true;
    },
    onScroll: (ev) => {
      scrollX.value = ev.contentOffset.x;
    },
    onMomentumEnd: (ev) => {
      isPagerScrolling.value = false;
      if (pagerWidth <= 0) return;
      const idx = Math.round(ev.contentOffset.x / pagerWidth);
      isActiveTabFocused.value = idx === 0;
      runOnJS(handlePagerTabSync)(idx === 1 ? 'history' : 'active');
    },
  });

  useEffect(() => {
    if (pagerWidth <= 0 || isUserDraggingPagerRef.current || isPagerScrolling.value) return;
    const targetX = activeTab === 'history' ? pagerWidth : 0;
    pagerRef.current?.scrollTo({ x: targetX, animated: false });
    scrollX.value = targetX;
    isActiveTabFocused.value = activeTab === 'active';
  }, [activeTab, isActiveTabFocused, isPagerScrolling, pagerWidth, scrollX]);

  const scrollToTab = useCallback(
    (nextTab: OrdersTab) => {
      if (nextTab === activeTab) return;
      hapticLight();
      if (pagerWidth > 0) {
        isPagerScrolling.value = true;
        isActiveTabFocused.value = nextTab === 'active';
        pagerRef.current?.scrollTo({
          x: nextTab === 'history' ? pagerWidth : 0,
          animated: true,
        });
      } else {
        isActiveTabFocused.value = nextTab === 'active';
        setActiveTab(nextTab);
      }
    },
    [activeTab, isActiveTabFocused, isPagerScrolling, pagerWidth],
  );

  const triggerJellyRefresh = useCallback(() => {
    hapticMedium();
  }, []);
  const [loading, setLoading] = useState(
    () => !(initialSnapshot.loaded && initialSnapshot.orders.length > 0),
  );
  const [refreshing, setRefreshing] = useState(false);

  const triggerPullRefresh = useCallback(() => {
    onRefreshRef.current();
  }, []);

  const activeNativeScrollGesture = useMemo(() => Gesture.Native(), []);
  const historyNativeScrollGesture = useMemo(() => Gesture.Native(), []);

  const {
    pullDistance: activePullDistance,
    pullGesture: activePullGesture,
    isAutoRefreshing: isActiveAutoRefreshing,
    triggerProgrammaticRefresh: triggerActiveProgrammaticRefresh,
  } = useJellyPullToRefresh({
    scrollY: activeScrollY,
    refreshing,
    onRefresh: triggerPullRefresh,
    nativeScrollGesture: activeNativeScrollGesture,
  });

  const {
    pullDistance: historyPullDistance,
    pullGesture: historyPullGesture,
    isAutoRefreshing: isHistoryAutoRefreshing,
    triggerProgrammaticRefresh: triggerHistoryProgrammaticRefresh,
  } = useJellyPullToRefresh({
    scrollY: historyScrollY,
    refreshing,
    onRefresh: triggerPullRefresh,
    nativeScrollGesture: historyNativeScrollGesture,
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSynced, setIsSynced] = useState(false);

  const [selectedQR, setSelectedQR] = useState<string | null>(null);
  const activeQR = useRef<string | null>(null);
  const [loadingQR, setLoadingQR] = useState<string | null>(null);
  const [selectedOrderItems, setSelectedOrderItems] = useState<{ id: string; items: any[] } | null>(null);
  const [loadingOrderDetails, setLoadingOrderDetails] = useState<string | null>(null);
  const [autoBrightness, setAutoBrightness] = useState(false);
  const originalBrightness = useRef<number | null>(null);

  const nowRef = useMemo(() => getSyncedUtcDate(), [orders]);

  const activeOrders = useMemo(
    () => orders.filter((o) => isActiveOrder(o, nowRef)),
    [orders, nowRef],
  );

  const historyOrders = useMemo(
    () => orders.filter((o) => !isActiveOrder(o, nowRef)),
    [orders, nowRef],
  );

  const historySections = useMemo<OrderDateSection<HistoryOrderItem>[]>(
    () => groupOrdersByDate(historyOrders, nowRef),
    [historyOrders, nowRef],
  );

  type HistoryRow =
    | {
        type: 'header';
        key: string;
        title: string;
        orderCount: number;
        totalSpend: number;
        isFirstDay: boolean;
        cardIdx: number;
      }
    | {
        type: 'order';
        key: string;
        item: HistoryOrderItem;
        isFirstInDay: boolean;
        isLastInDay: boolean;
        slotColor: string;
        cardIdx: number;
      };

  const historyRows = useMemo<HistoryRow[]>(() => {
    const rows: HistoryRow[] = [];
    let cardIdx = 0;
    historySections.forEach((section, secIdx) => {
      rows.push({
        type: 'header',
        key: `hdr_${section.title}`,
        title: section.title,
        orderCount: section.orderCount,
        totalSpend: section.totalSpend,
        isFirstDay: secIdx === 0,
        cardIdx,
      });
      const len = section.data.length;
      section.data.forEach((item, idx) => {
        const thisIdx = cardIdx++;
        const slotId = inferMealSlot({ sname: item.sname, time: item.time });
        rows.push({
          type: 'order',
          key: `hist_${item.orderId}_${idx}`,
          item,
          isFirstInDay: idx === 0,
          isLastInDay: idx === len - 1,
          slotColor: TIMELINE_SLOT_COLORS[slotId] || '#3B82F6',
          cardIdx: thisIdx,
        });
      });
    });
    return rows;
  }, [historySections]);

  useEffect(() => {
    activeFerrisEnabledVal.value = !reduceMotion && visualEffects === 'full' && activeOrders.length >= 4;
    historyFerrisEnabledVal.value = !reduceMotion && visualEffects === 'full' && historyOrders.length >= 4;
  }, [activeFerrisEnabledVal, activeOrders.length, historyFerrisEnabledVal, historyOrders.length, reduceMotion, visualEffects]);

  useEffect(() => {
    if (windowHeight > 0) {
      const floorH = Math.max(520, windowHeight - 160);
      if (floorH > viewportHeightVal.value) {
        viewportHeightVal.value = floorH;
      }
    }
  }, [viewportHeightVal, windowHeight]);

  const hydrateItemSummaries = useCallback(async (list: HistoryOrderItem[]) => {
    const syncedNow = getSyncedUtcDate();
    const activeFirst = [
      ...list.filter((o) => isActiveOrder(o, syncedNow)),
      ...list.filter((o) => !isActiveOrder(o, syncedNow)),
    ];
    const toFetch = activeFirst
      .filter((o) => o.orderId && !hydratedItemIdsRef.current.has(o.orderId))
      .slice(0, MAX_ITEM_SUMMARY_HYDRATIONS);

    if (toFetch.length === 0) return;

    const chunkSize = 5;
    for (let i = 0; i < toFetch.length; i += chunkSize) {
      const chunk = toFetch.slice(i, i + chunkSize);
      const updates: Record<string, string> = {};
      await Promise.allSettled(
        chunk.map(async (ord) => {
          hydratedItemIdsRef.current.add(ord.orderId);
          const res = await api.getOrderItems(ord.orderId);
          const summary = buildItemSummary(res);
          if (summary) {
            updates[ord.orderId] = summary;
          }
        }),
      );
      if (Object.keys(updates).length > 0) {
        setItemSummaries((prev) => ({ ...prev, ...updates }));
      }
    }
  }, []);

  const showQR = useCallback(async (orderId: string) => {
    activeQR.current = orderId;
    let settled = false;
    const spinnerTimer = setTimeout(() => {
      if (!settled && activeQR.current === orderId) {
        setLoadingQR(orderId);
      }
    }, 160);
    try {
      const handleData = (rawB64: any) => {
        if (rawB64 && activeQR.current === orderId) {
          settled = true;
          clearTimeout(spinnerTimer);
          const cleanB64 = String(rawB64).replace(/^"|"$/g, '').trim();
          setSelectedQR(`data:image/png;base64,${cleanB64}`);
          setLoadingQR(null);
        }
      };

      const rawB64 = await api.getQRData(orderId, handleData);
      if (rawB64) handleData(rawB64);
    } catch (e) {
      settled = true;
      clearTimeout(spinnerTimer);
      console.error(e);
      showDialog({
        title: 'QR Unavailable',
        message: 'Failed to load QR Code. Please try again.',
        tone: 'danger',
      });
      if (activeQR.current === orderId) setLoadingQR(null);
    }
  }, [showDialog]);

  const fetchHistory = useCallback(async (force = false) => {
    try {
      setIsSyncing(true);
      setIsSynced(false);
      const session = getSession();

      const formatAndSetOrders = (parsedOrders: HistoryOrderItem[], warmRecentQr: boolean, isFinalFetch: boolean) => {
        setOrders(parsedOrders);

        if (!autoSelectedTabRef.current && (parsedOrders.length > 0 || isFinalFetch)) {
          autoSelectedTabRef.current = true;
          const syncedNow = getSyncedUtcDate();
          setActiveTab(parsedOrders.some((o) => isActiveOrder(o, syncedNow)) ? 'active' : 'history');
        }

        if (warmRecentQr) {
          let warmed = 0;
          for (const ord of parsedOrders) {
            if (warmed >= 3) break;
            if (isSuccessOrderStatus(ord.status) && ord.orderId) {
              warmed++;
              if (!warmedQrIdsRef.current.has(ord.orderId)) {
                warmedQrIdsRef.current.add(ord.orderId);
                api.getQRData(ord.orderId).catch(() => {});
              }
            }
          }
          void hydrateItemSummaries(parsedOrders);
        }

        if (params.openLatestQr === '1' && !autoOpenedLatestQrRef.current && parsedOrders.length > 0) {
          const syncedNow = getSyncedUtcDate();
          const latestSuccess =
            parsedOrders.find((o) => isActiveOrder(o, syncedNow) && o.orderId) ??
            parsedOrders.find((o) => isSuccessOrderStatus(o.status) && o.orderId) ??
            parsedOrders[0];
          if (latestSuccess?.orderId) {
            autoOpenedLatestQrRef.current = true;
            void showQR(latestSuccess.orderId);
          }
        }
        setLoading(false);
      };

      const snap = ordersStore.getSnapshot();
      if (snap.loaded && snap.orders.length > 0) {
        formatAndSetOrders(snap.orders as HistoryOrderItem[], false, false);
        void hydrateItemSummaries(snap.orders as HistoryOrderItem[]);
      }

      const freshOrders = await ordersStore.refresh(session.internalId, { force });
      formatAndSetOrders(freshOrders as HistoryOrderItem[], true, true);

      setIsSyncing(false);
      setIsSynced(true);
      setTimeout(() => setIsSynced(false), 3000);
    } catch (e) {
      console.error(e);
      setLoading(false);
      setIsSyncing(false);
    }
  }, [hydrateItemSummaries, params.openLatestQr, showQR]);

  const activeTabRef = useRef<OrdersTab>(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    void getBrightnessPref().then((pref) => setAutoBrightness(pref));
    let rafId: number | null = null;
    let didReady = false;

    const runJellyReload = () => {
      if (activeTabRef.current === 'history') {
        void triggerHistoryProgrammaticRefresh(() => fetchHistory(true));
      } else {
        void triggerActiveProgrammaticRefresh(() => fetchHistory(true));
      }
    };

    const markReady = (e?: { data?: { closing?: boolean } }) => {
      if (e?.data?.closing || didReady) return;
      didReady = true;
      rafId = requestAnimationFrame(() => {
        isScreenReadyVal.value = true;
        setSiblingTabMounted(true);
        runJellyReload();
      });
    };

    const fallbackTimer = setTimeout(() => markReady(), 420);
    const unsubTransition = (navigation as any).addListener('transitionEnd', markReady);
    const appSub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if ((prev === 'background' || prev === 'inactive') && nextState === 'active' && didReady) {
        isScreenReadyVal.value = true;
        activeListRef.current?.scrollToOffset({ offset: 0, animated: true });
        historyListRef.current?.scrollToOffset({ offset: 0, animated: true });
        runJellyReload();
      }
    });
    return () => {
      clearTimeout(fallbackTimer);
      unsubTransition?.();
      if (rafId !== null) cancelAnimationFrame(rafId);
      appSub.remove();
    };
  }, [
    fetchHistory,
    isScreenReadyVal,
    navigation,
    params.forceRefresh,
    triggerActiveProgrammaticRefresh,
    triggerHistoryProgrammaticRefresh,
  ]);

  useEffect(() => {
    void (async () => {
      if (Platform.OS === 'web' || !autoBrightness) return;
      try {
        if (selectedQR) {
          if (Platform.OS === 'ios' && originalBrightness.current === null) {
            originalBrightness.current = await Brightness.getBrightnessAsync();
          }
          await Brightness.setBrightnessAsync(1);
        } else {
          if (Platform.OS === 'android') {
            await Brightness.restoreSystemBrightnessAsync();
          } else if (Platform.OS === 'ios' && originalBrightness.current !== null) {
            await Brightness.setBrightnessAsync(originalBrightness.current);
            originalBrightness.current = null;
          }
        }
      } catch {}
    })();
  }, [selectedQR, autoBrightness]);

  useEffect(() => {
    return () => {
      if (Platform.OS === 'android') {
        Brightness.restoreSystemBrightnessAsync().catch(() => {});
      } else if (Platform.OS === 'ios' && originalBrightness.current !== null) {
        Brightness.setBrightnessAsync(originalBrightness.current).catch(() => {});
        originalBrightness.current = null;
      }
    };
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchHistory(true);
    setRefreshing(false);
  }, [fetchHistory]);

  const showOrderDetails = useCallback(async (orderId: string) => {
    let settled = false;
    const spinnerTimer = setTimeout(() => {
      if (!settled) {
        setLoadingOrderDetails(orderId);
      }
    }, 160);
    try {
      const res = await api.getOrderItems(orderId);
      if (res && Array.isArray(res)) {
        const summary = buildItemSummary(res);
        if (summary) {
          setItemSummaries((prev) => ({ ...prev, [orderId]: summary }));
        }
        setSelectedOrderItems({ id: orderId, items: res });
      } else {
        showDialog({
          title: 'Order Details Unavailable',
          message: 'Could not load order details right now.',
          tone: 'danger',
        });
      }
    } catch (e) {
      console.error(e);
      showDialog({
        title: 'Order Details Error',
        message: 'Failed to fetch order details.',
        tone: 'danger',
      });
    } finally {
      settled = true;
      clearTimeout(spinnerTimer);
      setLoadingOrderDetails(null);
    }
  }, [showDialog]);

  const handleShowDetailsPress = useCallback((orderId: string) => {
    void showOrderDetails(orderId);
  }, [showOrderDetails]);

  const handleShowQrPress = useCallback((orderId: string) => {
    void showQR(orderId);
  }, [showQR]);

  const renderActiveItem = useCallback(
    ({ item, index }: { item: HistoryOrderItem; index: number }) => (
      <FerrisOrderCard
        index={index}
        scrollYVal={activeScrollY}
        viewportHeightVal={viewportHeightVal}
        ferrisEnabledVal={activeFerrisEnabledVal}
        reduceMotion={reduceMotion}
        estimatedHeight={132}
      >
        <JellyPullItem
          index={index}
          pullDistance={activePullDistance}
          reduceMotion={reduceMotion}
        >
          <ActiveTicketCard
            item={item}
            summaryText={itemSummaries[item.orderId] || shortOrderFallback(item.orderId)}
            isDark={isDark}
            colors={colors}
            styles={styles}
            loadingDetails={loadingOrderDetails === item.orderId}
            loadingQr={loadingQR === item.orderId}
            isPagerScrollingVal={isPagerScrolling}
            isActiveTabFocusedVal={isActiveTabFocused}
            isScreenReadyVal={isScreenReadyVal}
            onShowDetails={handleShowDetailsPress}
            onShowQr={handleShowQrPress}
          />
        </JellyPullItem>
      </FerrisOrderCard>
    ),
    [
      activeFerrisEnabledVal,
      activePullDistance,
      activeScrollY,
      colors,
      handleShowDetailsPress,
      handleShowQrPress,
      isActiveTabFocused,
      isDark,
      isPagerScrolling,
      isScreenReadyVal,
      itemSummaries,
      loadingOrderDetails,
      loadingQR,
      reduceMotion,
      styles,
      viewportHeightVal,
    ],
  );

  const renderHistoryRow = useCallback(
    ({ item: row, index }: { item: HistoryRow; index: number }) => {
      if (row.type === 'header') {
        return (
          <JellyPullItem
            index={row.cardIdx}
            pullDistance={historyPullDistance}
            reduceMotion={reduceMotion}
          >
            <View style={[styles.sectionHeaderRow, !row.isFirstDay && styles.sectionHeaderRowSpaced]}>
              <Text style={styles.sectionHeaderTitle}>{row.title}</Text>
              <Text style={styles.sectionHeaderMeta}>
                {row.orderCount} {row.orderCount === 1 ? 'order' : 'orders'}
                {row.totalSpend > 0 ? ` · ₹${formatInr(row.totalSpend)}` : ''}
              </Text>
            </View>
          </JellyPullItem>
        );
      }
      return (
        <FerrisOrderCard
          index={index}
          scrollYVal={historyScrollY}
          viewportHeightVal={viewportHeightVal}
          ferrisEnabledVal={historyFerrisEnabledVal}
          reduceMotion={reduceMotion}
          estimatedHeight={96}
        >
          <JellyPullItem
            index={row.cardIdx}
            pullDistance={historyPullDistance}
            reduceMotion={reduceMotion}
          >
            <View style={styles.timelineOrderRow}>
              <View style={styles.timelineRailCol} pointerEvents="none">
                <View style={[styles.timelineCapsule, { backgroundColor: row.slotColor }]} />
              </View>
              <View style={styles.timelineCardWrap}>
                <HistoryCompactCard
                  item={row.item}
                  summaryText={itemSummaries[row.item.orderId] || shortOrderFallback(row.item.orderId)}
                  colors={colors}
                  styles={styles}
                  loadingDetails={loadingOrderDetails === row.item.orderId}
                  onShowDetails={handleShowDetailsPress}
                />
              </View>
            </View>
          </JellyPullItem>
        </FerrisOrderCard>
      );
    },
    [
      colors,
      handleShowDetailsPress,
      historyFerrisEnabledVal,
      historyPullDistance,
      historyScrollY,
      itemSummaries,
      loadingOrderDetails,
      reduceMotion,
      styles,
      viewportHeightVal,
    ],
  );

  const stackScreenOptions = useMemo(
    () => ({
      headerTitle: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontWeight: '800', fontSize: 18, color: colors.text }}>
            Orders & QR
          </Text>
          {isSyncing && <ActivityIndicator size="small" color={colors.accentFallbackHex} />}
          {isSynced && !isSyncing && (
            <Ionicons name="checkmark-circle" size={18} color="#10B981" />
          )}
        </View>
      ),
      headerRight: () => null,
    }),
    [colors.accentFallbackHex, colors.text, isSynced, isSyncing],
  );

  onRefreshRef.current = () => {
    void onRefresh();
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={stackScreenOptions} />

      {/* 2-Tab Segmented Control with sliding UI-thread thumb */}
      <View style={styles.segmentContainer}>
        <View
          style={styles.segmentTrack}
          onLayout={(ev) => {
            const w = Math.round(ev.nativeEvent.layout.width);
            if (w > 0 && Math.abs(w - segmentTrackWidth) > 1) {
              setSegmentTrackWidth(w);
            }
          }}
        >
          {segThumbWidth > 0 && (
            <Reanimated.View
              style={[
                styles.segmentPillActiveThumb,
                { width: segThumbWidth },
                segThumbStyle,
              ]}
              pointerEvents="none"
            />
          )}
          <ScalePressable
            haptic="none"
            style={styles.segmentPill}
            onPress={() => scrollToTab('active')}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'active' }}
          >
            <Reanimated.Text
              style={[
                styles.segmentText,
                activeTab === 'active' && styles.segmentTextActive,
                activeSegTextStyle,
              ]}
            >
              {`Active (${activeOrders.length})`}
            </Reanimated.Text>
          </ScalePressable>

          <ScalePressable
            haptic="none"
            style={styles.segmentPill}
            onPress={() => scrollToTab('history')}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'history' }}
          >
            <Reanimated.Text
              style={[
                styles.segmentText,
                activeTab === 'history' && styles.segmentTextActive,
                historySegTextStyle,
              ]}
            >
              History
            </Reanimated.Text>
          </ScalePressable>
        </View>
      </View>

      <View
        style={{ flex: 1, overflow: 'hidden' }}
        onLayout={(ev) => {
          const w = Math.round(ev.nativeEvent.layout.width);
          const h = Math.round(ev.nativeEvent.layout.height);
          if (w > 0 && Math.abs(w - measuredPagerWidth) > 0.5) {
            setMeasuredPagerWidth(w);
          }
          const targetH = Math.max(windowHeight > 0 ? windowHeight - 160 : 0, h);
          if (targetH > 0 && Math.abs(targetH - viewportHeightVal.value) > 2) {
            viewportHeightVal.value = targetH;
          }
        }}
      >
      {loading && orders.length === 0 ? (
        <View style={styles.list}>
          {[0, 1, 2, 3].map((idx) => (
            <View key={idx} style={styles.historyCard}>
              <View style={styles.historyCardBody}>
                <View style={styles.historyMetaCol}>
                  <ShimmerSkeleton width="42%" height={11} borderRadius={6} />
                  <ShimmerSkeleton
                    width="74%"
                    height={14}
                    borderRadius={7}
                    style={{ marginTop: 6 }}
                  />
                </View>
                <View style={styles.historyRightCol}>
                  <ShimmerSkeleton width={38} height={14} borderRadius={6} />
                  <ShimmerSkeleton width={30} height={30} borderRadius={15} />
                </View>
              </View>
              <ShimmerSkeleton width="100%" height={18} borderRadius={0} />
            </View>
          ))}
        </View>
      ) : (
        <Reanimated.ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          bounces={false}
          scrollEventThrottle={16}
          onScroll={onPagerScroll}
          onScrollBeginDrag={() => {
            isUserDraggingPagerRef.current = true;
          }}
          onMomentumScrollEnd={() => {
            isUserDraggingPagerRef.current = false;
          }}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 0 }}
        >
          <View style={{ width: pagerWidth, height: '100%' }}>
            <AccentBarRefreshIndicator
              pullDistance={activePullDistance}
              refreshing={refreshing || isActiveAutoRefreshing}
              topOffset={0}
            />
            {(activeTab === 'active' || siblingTabMounted) && (
              <GestureDetector gesture={activePullGesture}>
                <GestureDetector gesture={activeNativeScrollGesture}>
                  <FerrisAnimatedFlatList
                  ref={activeListRef}
                  data={activeOrders}
                  keyExtractor={(item, idx) => `active_${item.orderId}_${idx}`}
                  renderItem={renderActiveItem}
                  CellRendererComponent={FerrisCellRenderer}
                  onScroll={onActiveListScroll}
                  scrollEventThrottle={16}
                  bounces={false}
                  overScrollMode="never"
                  removeClippedSubviews={false}
                  initialNumToRender={6}
                  maxToRenderPerBatch={4}
                  windowSize={5}
                  contentContainerStyle={styles.list}
                ListEmptyComponent={
                  <JellyPullItem
                    index={0}
                    pullDistance={activePullDistance}
                    reduceMotion={reduceMotion}
                  >
                    <View style={styles.emptyCard}>
                      <Ionicons name="qr-code-outline" size={38} color={colors.textMuted} />
                      <Text style={styles.emptyTitle}>No Active Passes</Text>
                      <Text style={styles.emptySub}>
                        Unredeemed orders ready for pickup will appear here as digital QR tickets.
                      </Text>
                    </View>
                  </JellyPullItem>
                }
                />
                </GestureDetector>
              </GestureDetector>
            )}
          </View>

          <View style={{ width: pagerWidth, height: '100%' }}>
            <AccentBarRefreshIndicator
              pullDistance={historyPullDistance}
              refreshing={refreshing || isHistoryAutoRefreshing}
              topOffset={0}
            />
            {(activeTab === 'history' || siblingTabMounted) && (
              <GestureDetector gesture={historyPullGesture}>
                <GestureDetector gesture={historyNativeScrollGesture}>
                  <FerrisAnimatedFlatList
                  ref={historyListRef}
                  data={historyRows}
                  keyExtractor={(row) => row.key}
                  renderItem={renderHistoryRow}
                  CellRendererComponent={FerrisCellRenderer}
                  onScroll={onHistoryListScroll}
                  scrollEventThrottle={16}
                  bounces={false}
                  overScrollMode="never"
                  removeClippedSubviews={false}
                  initialNumToRender={6}
                  maxToRenderPerBatch={4}
                  windowSize={5}
                  contentContainerStyle={styles.list}
                  ListEmptyComponent={
                    <JellyPullItem
                      index={0}
                      pullDistance={historyPullDistance}
                      reduceMotion={reduceMotion}
                    >
                      <View style={styles.emptyCard}>
                        <Ionicons name="receipt-outline" size={38} color={colors.textMuted} />
                        <Text style={styles.emptyTitle}>No Past Orders Yet</Text>
                        <Text style={styles.emptySub}>
                          Delivered and past orders will appear here grouped by day.
                        </Text>
                      </View>
                    </JellyPullItem>
                  }
                  />
                </GestureDetector>
              </GestureDetector>
            )}
          </View>
        </Reanimated.ScrollView>
      )}
      </View>

      {/* QR Pass Modal (Option A — No Share button) */}
      <QrPassModal
        visible={!!selectedQR}
        qrUri={selectedQR}
        orderId={activeQR.current}
        mealSlot={orders.find((o) => o.orderId === activeQR.current)?.sname ?? null}
        itemSummary={
          activeQR.current
            ? itemSummaries[activeQR.current] ?? null
            : null
        }
        brightnessBoosted={autoBrightness && Platform.OS !== 'web'}
        onClose={() => {
          setSelectedQR(null);
          activeQR.current = null;
        }}
      />

      {/* Order Details Modal */}
      <AnimatedModalShell
        visible={selectedOrderItems !== null}
        variant="center"
        onRequestClose={() => setSelectedOrderItems(null)}
        contentStyle={styles.detailsModalWrapper}
      >
            <Text style={styles.detailsModalTitle} selectable>
              Order #{selectedOrderItems?.id}
            </Text>
            <View style={styles.detailsDivider} />
            <ScrollView style={{ width: '100%', maxHeight: 320 }}>
              {selectedOrderItems?.items.map((it: any, index: number) => (
                <View key={index} style={styles.detailsItemRow}>
                  <View style={styles.detailsItemNameContainer}>
                    <Text style={styles.detailsItemName}>
                      {toDisplayTitleCase(String(it.itmdes || it.name || 'Item'))}
                    </Text>
                  </View>
                  <View style={styles.detailsItemRight}>
                    <Text style={styles.detailsItemQty}>{it.pqty}×</Text>
                    <Text style={styles.detailsItemPrice}>₹{formatInr(Number(it.itot) || 0)}</Text>
                  </View>
                </View>
              ))}
            </ScrollView>
            <ScalePressable
              style={styles.closeBtn}
              onPress={() => setSelectedOrderItems(null)}
            >
              <Text style={styles.closeBtnText}>Close</Text>
            </ScalePressable>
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
    segmentContainer: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 4,
    },
    segmentTrack: {
      flexDirection: 'row',
      position: 'relative',
      backgroundColor: colors.surface,
      borderRadius: 999,
      padding: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    segmentPill: {
      flex: 1,
      paddingVertical: 8.5,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1,
    },
    segmentPillActiveThumb: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: 4,
      borderRadius: 999,
      backgroundColor: colors.accent,
    },
    segmentPillActive: {
      backgroundColor: colors.accent,
    },
    segmentText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    segmentTextActive: {
      color: colors.onAccent,
      fontWeight: '700',
    },
    list: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 32,
    },
    centerBox: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      gap: 10,
    },
    cardPressed: {
      opacity: 0.88,
    },
    cardLoadingOverlay: {
      position: 'absolute',
      top: 10,
      right: 10,
    },

    // Active Digital Ticket Card (Style 2: Deep Cutout + Inner Glow via SVG)
    ticketCard: {
      backgroundColor: 'transparent',
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingTop: 15,
      paddingBottom: 15,
      marginBottom: 14,
      position: 'relative',
    },
    ticketCardFallback: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(17, 17, 19, 0.12)',
    },
    ticketTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
    },
    ticketSlotTime: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: colors.textSecondary,
      letterSpacing: 0.1,
    },
    activeStatusPill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(34, 197, 94, 0.16)' : '#DCFCE7',
    },
    activeStatusPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#4ADE80' : '#15803D',
    },
    ticketSummary: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      marginTop: 8,
      lineHeight: 21,
    },
    ticketPerfRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 22,
      marginHorizontal: -18,
      marginVertical: 4,
      position: 'relative',
    },
    ticketDashWrap: {
      flex: 1,
      marginHorizontal: TICKET_NOTCH_R + 8,
      justifyContent: 'center',
    },
    ticketActionBar: {
      minHeight: 38,
      justifyContent: 'center',
      alignItems: 'center',
      position: 'relative',
    },
    showQrPrimaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      backgroundColor: colors.accent,
      paddingHorizontal: 20,
      paddingVertical: 9,
      borderRadius: 999,
      minWidth: 136,
    },
    showQrPrimaryText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.onAccent,
    },

    // History Section (H1) & Timeline Rail
    sectionHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 4,
      marginBottom: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: isAmoled ? 'rgba(22, 22, 26, 0.92)' : isDark ? 'rgba(32, 32, 38, 0.9)' : 'rgba(241, 245, 249, 0.94)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    sectionHeaderRowSpaced: {
      marginTop: 24,
    },
    sectionHeaderTitle: {
      fontSize: 11.5,
      fontWeight: '800',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.7,
    },
    sectionHeaderMeta: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    timelineOrderRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    timelineRailCol: {
      width: 16,
      alignItems: 'center',
      justifyContent: 'center',
      paddingBottom: 9,
    },
    timelineCapsule: {
      width: 3,
      height: 32,
      borderRadius: 999,
    },
    timelineCardWrap: {
      flex: 1,
      minWidth: 0,
    },
    historyCard: {
      backgroundColor: colors.surface,
      borderRadius: 15,
      marginBottom: 9,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: 'hidden',
      position: 'relative',
    },
    historyCardBody: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 13,
      paddingTop: 10,
      paddingBottom: 9,
    },
    historyMetaCol: {
      flex: 1,
      minWidth: 0,
    },
    historyRightCol: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 0,
    },
    historyPriceText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    historySlotTime: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    historySummary: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
      marginTop: 2,
      lineHeight: 18,
    },
    historyStatusStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 13,
      paddingVertical: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    historyStripGreen: {
      backgroundColor: isDark ? 'rgba(34, 197, 94, 0.12)' : 'rgba(22, 163, 74, 0.10)',
      borderTopColor: isDark ? 'rgba(74, 222, 128, 0.18)' : 'rgba(22, 163, 74, 0.18)',
    },
    historyStripNeutral: {
      backgroundColor: colors.elevated,
      borderTopColor: colors.border,
    },
    historyStripRed: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(220, 38, 38, 0.10)',
      borderTopColor: isDark ? 'rgba(248, 113, 113, 0.20)' : 'rgba(220, 38, 38, 0.18)',
    },
    historyStatusDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
    },
    historyDotGreen: {
      backgroundColor: isDark ? '#4ADE80' : '#16A34A',
    },
    historyDotNeutral: {
      backgroundColor: colors.textSecondary,
    },
    historyDotRed: {
      backgroundColor: isDark ? '#F87171' : '#DC2626',
    },
    historyBadgeText: {
      fontSize: 10.5,
      fontWeight: '700',
    },
    historyBadgeTextGreen: {
      color: isDark ? '#86EFAC' : '#166534',
    },
    historyBadgeTextNeutral: {
      color: colors.textSecondary,
    },
    historyBadgeTextRed: {
      color: isDark ? '#FCA5A5' : '#991B1B',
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
      fontSize: 16,
      fontWeight: '800',
      color: colors.text,
    },
    emptySub: {
      color: colors.textSecondary,
      fontSize: 13,
      textAlign: 'center',
      lineHeight: 19,
    },

    // Modals
    modalContainer: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.72)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    detailsModalWrapper: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 22,
      width: '92%',
      maxWidth: 400,
      alignItems: 'center',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    detailsModalTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    detailsDivider: {
      width: '100%',
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.divider,
      marginVertical: 14,
    },
    detailsItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 12,
      paddingHorizontal: 2,
    },
    detailsItemNameContainer: {
      flex: 1,
      marginRight: 12,
    },
    detailsItemName: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
    },
    detailsItemRight: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 10,
    },
    detailsItemQty: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    detailsItemPrice: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      minWidth: 56,
      textAlign: 'right',
    },
    closeBtn: {
      backgroundColor: colors.elevated,
      paddingVertical: 11,
      paddingHorizontal: 24,
      borderRadius: 999,
      minWidth: 120,
      alignItems: 'center',
      marginTop: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    closeBtnText: {
      color: colors.text,
      fontWeight: '700',
      fontSize: 14,
    },
  });
