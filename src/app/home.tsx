import React, { startTransition, useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef, useContext, useSyncExternalStore } from 'react';
import { Animated, AppState, BackHandler, InteractionManager, Keyboard, PanResponder, ScrollView, View, Text, StyleSheet, FlatList, ActivityIndicator, TextInput, Platform, Pressable, UIManager, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, type NativeGesture } from 'react-native-gesture-handler';
import { AccentBarRefreshIndicator, useJellyPullToRefresh } from '../components/JellyPullToRefresh';
import { Image as ExpoImage } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter, useFocusEffect, useNavigation } from 'expo-router';
import {
  api,
  getSession,
  setSession,
  getCart,
  updateCart,
  clearSessionAsync,
  getIncludeTodayPref,
  setIncludeTodayPref,
  getNeedsBalanceReload,
  setNeedsBalanceReload,
  setTimeOffset,
  getInternetDate,
  getAccountSwitchEpoch,
  getActiveAccount,
  getSavedAccounts,
  registerAccountSwitchListener,
  updateActiveAccountBalanceSnapshot,
  type StoredAccount,
} from '../utils/api';
import { removeAccount } from '../utils/accountVault';
import { canSwitchAccount, switchAccount } from '../utils/accountSwitch';
import { AccountSwitcherSheet } from '../components/AccountSwitcherSheet';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import {
  evaluateReorderAvailability,
  findLastOrderForSlot,
  getSlotSuggestionVisibility,
  hasOrderForSlotToday,
  type ReorderHistoryOrder,
  type ReorderOrderItem,
} from '../utils/reorder';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { publishCart, useCartQuantity } from '../utils/cartQuantities';
import { FERRIS_REST, ferrisCardStyle } from '../utils/ferrisMotion';
import {
  fitCartToStock,
  forEachLimited,
  formatBalance,
  mapMenuResponse,
  reuseArray,
  reuseUnchangedItems,
} from '../utils/menuItems';
import { syncQuickMessWidget } from '../utils/widgetSync';
import {
  extractMenuCategories,
  filterMenuItems,
  isFavoriteItem,
  normalizeItemName,
  sortFavoritesAndPurchaseRank,
  type DietaryFilter,
  type ItemPurchaseStat,
} from '../utils/menuFilter';
import { loadFavorites, toggleFavoriteName } from '../utils/favorites';
import {
  DEFAULT_CUSTOM_FILTERS,
  loadCustomFilters,
  mergeDiscoveredCategories,
  type CustomFilterChip,
} from '../utils/customFilters';
import {
  hapticConfirm,
  hapticDeep,
  hapticDetent,
  hapticMedium,
  hapticSoftFall,
  hapticTap,
  hapticTick,
  hapticToggleOn,
} from '../utils/haptics';
import { PopIn } from '../components/PopIn';
import Reanimated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  FadeInDown,
  FadeOutDown,
  interpolate,
  interpolateColor,
  runOnJS,
  useAnimatedKeyboard,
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
import { ScalePressable } from '../components/ScalePressable';
import CustomSwitch from '../components/CustomSwitch';
import { RollingNumber } from '../components/RollingNumber';
import { ShimmerSkeleton } from '../components/ShimmerSkeleton';
import { AnimatedModalShell } from '../components/AnimatedModalShell';
import { useThemedDialog } from '../components/ThemedDialogProvider';
import { useReduceMotion, useVisualEffects } from '../utils/motionPrefs';
import { ordersStore, useOrdersStore } from '../utils/ordersStore';
import { walletStore } from '../utils/walletStore';
import { DEMO_OPEN_SLOT_ID, isDemoMode, useDemoMode } from '../stores/demoStore';
import { DemoModeBanner } from '../components/DemoModeBanner';
import { cycleDietary, MenuFilterBar } from '../components/MenuFilterBar';
import {
  computeBudgetRunway,
  computeSpendInsights,
  inferMealSlot,
  parseOrderDate,
} from '../utils/insights';
import { isActiveOrder, isSuccessOrderStatus, parseTimeMinutes } from '../utils/orderUtils';
import NetInfo from '@react-native-community/netinfo';
import { Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Application from 'expo-application';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  checkForUpdates,
  CURRENT_APP_VERSION,
  getSkippedUpdateVersion,
  markAutoUpdateCheckDone,
  shouldRunAutoUpdateCheck,
  type UpdateCheckResult,
} from '../utils/updateChecker';
import { UpdatePromptModal } from '../components/UpdatePromptModal';
import { ReportIssueModal } from '../components/ReportIssueModal';
import {
  clearPendingCrash,
  peekPendingCrash,
  type PendingCrashInfo,
} from '../utils/diagnostics';
import {
  getAllowanceEndDayPref,
  getNicknamePref,
  setAllowanceEndDayPref,
  setPrivacyModeCache,
} from '../utils/prefs';
import { getSyncedUtcDate } from '../utils/api';
import {
  calculateAllowanceRemainingDays,
  getSessionById,
  getSlotCountdownStatus,
  type SessionId,
} from '../utils/schedule';

const PRIVACY_BALANCE_KEY = 'quickmess_privacy_balance_v1';

const DRAWER_WIDTH = 285;

function getTimeGreeting(hour: number): { label: string; fallbackEmoji: string } {
  if (hour >= 5 && hour < 12) return { label: 'Good Morning', fallbackEmoji: '☀️' };
  if (hour >= 12 && hour < 17) return { label: 'Good Afternoon', fallbackEmoji: '☀️' };
  if (hour >= 17 && hour < 21) return { label: 'Good Evening', fallbackEmoji: '🌇' };
  return { label: 'Good Night', fallbackEmoji: '🌙' };
}

function weatherCodeToEmoji(code: number, isDay: boolean): string {
  if (code === 0) return isDay ? '☀️' : '🌙';
  if (code === 1 || code === 2) return isDay ? '⛅' : '🌙';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return '🌧️';
  if (code >= 95) return '⛈️';
  return isDay ? '🌤️' : '🌙';
}

function formatDisplayName(fullName: string, nickname: string): string {
  const cleanNick = nickname.trim();
  if (cleanNick) return cleanNick;
  const firstWord = (fullName || '').trim().split(/\s+/)[0];
  if (!firstWord) return 'Student';
  return firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase();
}

const SESSIONS = [
  { id: '1', title: 'Breakfast' },
  { id: '2', title: 'Lunch' },
  { id: '3', title: 'Snacks' },
  { id: '4', title: 'Dinner' }
];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];





type HomeStyles = ReturnType<typeof createStyles>;

interface HomeMenuCardProps {
  item: any;
  isFav: boolean;
  isDark: boolean;
  styles: HomeStyles;
  onToggleFavorite: (name: string) => void;
  onAddToCart: (item: any) => void;
  onRemoveFromCart: (item: any) => void;
}

function formatRupeePrice(raw: unknown): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return `₹${raw ?? 0}`;
  if (Number.isInteger(num)) return `₹${num}`;
  const fixed = num.toFixed(2);
  return fixed.endsWith('.00') ? `₹${Math.round(num)}` : `₹${fixed}`;
}

function getStockStripTheme(stockQty: number, isDark: boolean) {
  if (stockQty <= 5) {
    return {
      bg: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
      dot: '#EF4444',
      text: isDark ? '#F87171' : '#B91C1C',
    };
  }
  if (stockQty <= 15) {
    return {
      bg: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
      dot: '#F59E0B',
      text: isDark ? '#FBBF24' : '#B45309',
    };
  }
  return {
    bg: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5',
    dot: '#10B981',
    text: isDark ? '#34D399' : '#047857',
  };
}

const APP_VERSION_LABEL = `QuickMess v${Application.nativeApplicationVersion ?? CURRENT_APP_VERSION}`;

const FerrisAnimatedFlatList = Reanimated.createAnimatedComponent(
  FlatList,
) as unknown as typeof FlatList;

interface HomeCellLayoutContextValue {
  cellY: SharedValue<number>;
  cellH: SharedValue<number>;
  cellIndex: SharedValue<number>;
}

const HomeCellLayoutContext = React.createContext<HomeCellLayoutContextValue | null>(null);

const FerrisHomeCellRenderer = React.memo(function FerrisHomeCellRenderer({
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
    <HomeCellLayoutContext.Provider value={ctxValue}>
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
    </HomeCellLayoutContext.Provider>
  );
});

const ESTIMATED_MENU_CARD_HEIGHT = 96;

const FerrisMenuCard = React.memo(function FerrisMenuCard({
  index,
  scrollYVal,
  viewportHeightVal,
  headerClampVal,
  totalHeaderHeight,
  safeBottom,
  reduceMotion,
  ferrisDisabled,
  activeSlotIdxVal,
  slotIndex,
  item,
  isFav,
  isDark,
  styles,
  onToggleFavorite,
  onAddToCart,
  onRemoveFromCart,
}: HomeMenuCardProps & {
  index: number;
  scrollYVal: SharedValue<number>;
  viewportHeightVal: SharedValue<number>;
  headerClampVal: SharedValue<number>;
  totalHeaderHeight: number;
  safeBottom: number;
  reduceMotion: boolean;
  ferrisDisabled: boolean;
  activeSlotIdxVal: SharedValue<number>;
  slotIndex: number;
}) {
  const cellLayout = useContext(HomeCellLayoutContext);
  const ferrisStyle = useAnimatedStyle(() => {
    const flatListH = viewportHeightVal.value;
    if (reduceMotion || ferrisDisabled || activeSlotIdxVal.value !== slotIndex || flatListH <= 0) {
      return FERRIS_REST;
    }
    const hasMeasuredCell =
      cellLayout &&
      cellLayout.cellY.value >= 0 &&
      cellLayout.cellIndex.value === index;
    const cardHeight =
      hasMeasuredCell && cellLayout.cellH.value > 12
        ? cellLayout.cellH.value - 10
        : ESTIMATED_MENU_CARD_HEIGHT;
    const cardTop = hasMeasuredCell
      ? cellLayout.cellY.value
      : totalHeaderHeight + 10 + index * (ESTIMATED_MENU_CARD_HEIGHT + 10);
    const visibleTop = Math.max(10, totalHeaderHeight - headerClampVal.value);
    const visibleBottom = Math.max(visibleTop + 120, flatListH - (safeBottom + 76));
    return ferrisCardStyle(cardTop, cardHeight, scrollYVal.value, flatListH, visibleTop, visibleBottom);
  });

  return (
    <Reanimated.View style={ferrisStyle}>
      <HomeMenuCard
        item={item}
        isFav={isFav}
        isDark={isDark}
        styles={styles}
        onToggleFavorite={onToggleFavorite}
        onAddToCart={onAddToCart}
        onRemoveFromCart={onRemoveFromCart}
      />
    </Reanimated.View>
  );
});

const SoldOutToggleRow = React.memo(function SoldOutToggleRow({
  count,
  expanded,
  accentColor,
  textSecondaryColor,
  styles,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  accentColor: any;
  textSecondaryColor: string;
  styles: HomeStyles;
  onToggle: () => void;
}) {
  return (
    <View style={styles.soldOutToggleWrap}>
      <ScalePressable
        style={styles.soldOutToggleBtn}
        haptic="light"
        onPress={onToggle}
      >
        <Ionicons name="eye-off-outline" size={16} color={accentColor} />
        <Text style={styles.soldOutToggleText}>
          {expanded
            ? `Hide ${count} Sold Out ${count === 1 ? 'Item' : 'Items'}`
            : `Show ${count} Sold Out ${count === 1 ? 'Item' : 'Items'}`}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={textSecondaryColor}
        />
      </ScalePressable>
    </View>
  );
});

const SlotUnavailable = React.memo(function SlotUnavailable({
  failed,
  iconColor,
  styles,
  onRetry,
}: {
  failed: boolean;
  iconColor: string;
  styles: HomeStyles;
  onRetry: () => void;
}) {
  return (
    <View style={[styles.sessionClosedHeroInner, { width: '100%' }]}>
      <View style={styles.sessionClosedIconWrap}>
        <Ionicons
          name={failed ? 'cloud-offline-outline' : 'time-outline'}
          size={38}
          color={iconColor}
        />
      </View>
      <Text style={styles.sessionClosedTitle}>
        {failed ? "Couldn't load the menu" : 'Session not started'}
      </Text>
      <Text style={styles.sessionClosedSub}>
        {failed
          ? 'Check your connection and try again.'
          : 'This slot is not open for ordering right now.'}
      </Text>
      {failed && (
        <ScalePressable style={[styles.addButton, { marginTop: 16 }]} onPress={onRetry}>
          <Text style={styles.addText}>TRY AGAIN</Text>
        </ScalePressable>
      )}
    </View>
  );
});

const EMPTY_LIST_ITEMS: any[] = [];
const EMPTY_REORDER_ITEMS: ReorderOrderItem[] = [];

function toReorderItems(res: unknown): ReorderOrderItem[] {
  if (!Array.isArray(res)) return [];
  return res
    .map((d: any) => ({
      name: String(d.itmdes || d.name || '').trim(),
      quantity: Number(d.pqty ?? d.qty ?? 1) || 1,
      price: Number(d.rt ?? d.itot ?? 0) || 0,
    }))
    .filter((d) => d.name.length > 0);
}

/** Returns `prev` when both objects hold the same values, so memoized children can skip work. */
function keepIfEqual<T extends object>(prev: T | undefined, next: T): T {
  if (!prev) return next;
  const keys = Object.keys(next) as (keyof T)[];
  return keys.length === Object.keys(prev).length && keys.every((k) => Object.is(prev[k], next[k]))
    ? prev
    : next;
}

const HomeMenuCard = React.memo(function HomeMenuCard({
  item,
  isFav,
  isDark,
  styles,
  onToggleFavorite,
  onAddToCart,
  onRemoveFromCart,
}: HomeMenuCardProps) {
  const qty = useCartQuantity(String(item.pid));
  const showStockStrip = item.stockQty > 0 && item.stockQty < 999;
  const stockTheme = showStockStrip ? getStockStripTheme(item.stockQty, isDark) : null;
  const imageSource = useMemo(() => (item.img ? { uri: item.img } : undefined), [item.img]);
  const [failedImg, setFailedImg] = useState<string | null>(null);
  const showImageFallback = !item.img || failedImg === item.img;

  const handleStarPress = useCallback(() => {
    if (isFav) hapticTick();
    else hapticToggleOn();
    onToggleFavorite(item.ides || '');
  }, [isFav, item.ides, onToggleFavorite]);

  const handleRemovePress = useCallback(() => {
    if (qty <= 1) hapticSoftFall();
    else hapticTick();
    onRemoveFromCart(item);
  }, [item, onRemoveFromCart, qty]);

  const handleAddPress = useCallback(() => {
    hapticToggleOn();
    onAddToCart(item);
  }, [item, onAddToCart]);

  return (
    <View style={styles.card}>
      <View style={styles.cardMainRow}>
        <View style={styles.imageWrap}>
          <ExpoImage
            source={imageSource}
            recyclingKey={item.pid ? String(item.pid) : undefined}
            style={styles.image}
            contentFit="cover"
            cachePolicy="memory-disk"
            decodeFormat="rgb"
            allowDownscaling={true}
            priority="low"
            transition={0}
            onError={() => setFailedImg(item.img ?? null)}
          />
          {showImageFallback ? (
            <View style={styles.imageFallback} pointerEvents="none">
              <Ionicons name="fast-food-outline" size={24} color={isDark ? '#71717A' : '#A1A1AA'} />
            </View>
          ) : null}
          <ScalePressable
            style={styles.favBadge}
            onPress={handleStarPress}
            haptic="none"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={isFav ? 'Remove from favorites' : 'Add to favorites'}
          >
            <PopIn trigger={isFav} itemKey={String(item.pid)}>
              <Ionicons
                name={isFav ? 'star' : 'star-outline'}
                size={13}
                color={isFav ? '#F59E0B' : '#E2E8F0'}
              />
            </PopIn>
          </ScalePressable>
        </View>

        <View style={styles.cardInfo}>
          <Text style={styles.itemName} numberOfLines={2}>
            {toDisplayTitleCase(item.ides)}
          </Text>
          {item.ldes ? (
            <Text style={styles.itemSubName} numberOfLines={1}>
              {item.ldes}
            </Text>
          ) : null}
          {item.skudes ? (
            <Text style={styles.itemStall} numberOfLines={1}>
              {toDisplayTitleCase(item.skudes)}
            </Text>
          ) : null}
        </View>

        <View style={styles.actionContainer}>
          <Text style={styles.itemPrice} numberOfLines={1}>
            {formatRupeePrice(item.rt)}
          </Text>
          <PopIn trigger={qty > 0} itemKey={String(item.pid)}>
            {item.stockQty <= 0 ? (
              <Text style={styles.outOfStockText}>Out of Stock</Text>
            ) : qty > 0 ? (
              <View style={styles.qtyContainer}>
                <ScalePressable style={styles.qtyBtn} haptic="none" onPress={handleRemovePress}>
                  <Text style={styles.qtyText}>-</Text>
                </ScalePressable>
                <RollingNumber
                  value={String(qty)}
                  resetKey={item.pid ? String(item.pid) : undefined}
                  duration={220}
                  textStyle={styles.qtyValue}
                  containerStyle={{ marginHorizontal: 3 }}
                />
                <ScalePressable style={styles.qtyBtn} haptic="none" onPress={handleAddPress}>
                  <Text style={styles.qtyText}>+</Text>
                </ScalePressable>
              </View>
            ) : (
              <ScalePressable
                style={styles.addButton}
                haptic="none"
                onPress={handleAddPress}
              >
                <Text style={styles.addText}>ADD</Text>
              </ScalePressable>
            )}
          </PopIn>
        </View>
      </View>

      {showStockStrip && stockTheme && (
        <View style={[styles.stockFooterStrip, { backgroundColor: stockTheme.bg }]}>
          <View style={[styles.stockFooterDot, { backgroundColor: stockTheme.dot }]} />
          <Text style={[styles.stockFooterText, { color: stockTheme.text }]}>
            {item.stockQty} left in stock
          </Text>
        </View>
      )}
    </View>
  );
});

const AccentWashGradient = React.memo(function AccentWashGradient({
  id,
  accentHex,
  isDark,
}: {
  id: string;
  accentHex: string;
  isDark: boolean;
}) {
  return (
    <Svg
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      width="100%"
      height="100%"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
    >
      <Defs>
        <SvgLinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop
            offset="0"
            stopColor={accentHex}
            stopOpacity={isDark ? '0.13' : '0.08'}
          />
          <Stop offset="0.75" stopColor={accentHex} stopOpacity="0" />
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="1" height="1" fill={`url(#${id})`} />
    </Svg>
  );
});

interface SlotCountdownPillProps {
  sessionId: SessionId;
  mode: 'open' | 'upcoming' | 'header';
  styles: HomeStyles;
}

const SlotCountdownPill = React.memo(function SlotCountdownPill({
  sessionId,
  mode,
  styles,
}: SlotCountdownPillProps) {
  const [now, setNow] = useState<Date>(() => getSyncedUtcDate());

  useFocusEffect(
    useCallback(() => {
      setNow(getSyncedUtcDate());
      let intervalId: ReturnType<typeof setInterval> | null = null;

      const startTimer = () => {
        if (intervalId !== null || isDemoMode()) return;
        intervalId = setInterval(() => {
          setNow(getSyncedUtcDate());
        }, 30_000);
      };

      const stopTimer = () => {
        if (intervalId !== null) {
          clearInterval(intervalId);
          intervalId = null;
        }
      };

      if (AppState.currentState === 'active') {
        startTimer();
      }

      const sub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          setNow(getSyncedUtcDate());
          startTimer();
        } else {
          stopTimer();
        }
      });

      return () => {
        stopTimer();
        sub.remove();
      };
    }, []),
  );

  const cd = getSlotCountdownStatus(sessionId, now);
  if (mode === 'open' && cd.state !== 'open') return null;
  if (mode === 'upcoming' && cd.state !== 'upcoming') return null;

  if (mode === 'header') {
    if (cd.state === 'open') {
      return (
        <View
          style={[
            styles.countdownPill,
            cd.urgent ? styles.countdownPillUrgent : styles.countdownPillOpen,
            styles.headerCountdownPill,
          ]}
        >
          <View
            style={[
              styles.headerCountdownDot,
              {
                backgroundColor: cd.urgent
                  ? styles.countdownTextUrgent.color
                  : '#22C55E',
              },
            ]}
          />
          <Text
            style={[
              styles.countdownText,
              cd.urgent ? styles.countdownTextUrgent : styles.countdownTextOpen,
              styles.headerCountdownText,
            ]}
          >
            {cd.label}
          </Text>
        </View>
      );
    }

    if (cd.state === 'upcoming') {
      return (
        <View style={[styles.countdownPill, styles.countdownPillUpcoming, styles.headerCountdownPill]}>
          <Ionicons
            name="alarm-outline"
            size={12}
            color={styles.countdownTextUpcoming.color}
          />
          <Text style={[styles.countdownText, styles.countdownTextUpcoming, styles.headerCountdownText]}>
            {cd.label}
          </Text>
        </View>
      );
    }

    return null;
  }

  if (mode === 'upcoming') {
    return (
      <View style={[styles.countdownPill, styles.countdownPillUpcoming, { marginBottom: 10 }]}>
        <Ionicons
          name="alarm-outline"
          size={12}
          color={styles.countdownTextUpcoming.color}
        />
        <Text style={[styles.countdownText, styles.countdownTextUpcoming]}>
          {cd.label}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.countdownRow, { paddingHorizontal: 16, marginTop: 2, marginBottom: 8 }]}>
      <View
        style={[
          styles.countdownPill,
          cd.urgent ? styles.countdownPillUrgent : styles.countdownPillOpen,
        ]}
      >
        <Ionicons
          name="time-outline"
          size={12}
          color={
            cd.urgent
              ? styles.countdownTextUrgent.color
              : styles.countdownTextOpen.color
          }
        />
        <Text
          style={[
            styles.countdownText,
            cd.urgent ? styles.countdownTextUrgent : styles.countdownTextOpen,
          ]}
        >
          {cd.label}
        </Text>
      </View>
    </View>
  );
});

interface AnimatedSlotTabLabelProps {
  title: string;
  index: number;
  pagerWidth: number;
  scrollXVal: SharedValue<number>;
  activeColor: string;
  inactiveColor: string;
  baseStyle: any;
  isSelected: boolean;
}

const AnimatedSlotTabLabel = React.memo(function AnimatedSlotTabLabel({
  title,
  index,
  pagerWidth,
  scrollXVal,
  activeColor,
  inactiveColor,
  baseStyle,
  isSelected,
}: AnimatedSlotTabLabelProps) {
  const animStyle = useAnimatedStyle(() => {
    const progress = pagerWidth > 0 ? scrollXVal.value / pagerWidth : index;
    const color = interpolateColor(
      progress,
      [index - 1, index, index + 1],
      [inactiveColor, activeColor, inactiveColor],
    );
    return { color };
  });

  return (
    <Reanimated.Text
      style={[
        baseStyle,
        isSelected && { fontWeight: '700' as const },
        animStyle,
      ]}
    >
      {title}
    </Reanimated.Text>
  );
});

interface SlotPagerPageProps {
  slotId: SessionId;
  slotIndex: number;
  slotTitle: string;
  pagerWidth: number;
  isActivePage: boolean;
  shimmerActive: boolean;
  isPageLoading: boolean;
  page: {
    loaded: boolean;
    failed: boolean;
    menuItems: any[];
    closed: boolean;
    filtered: any[];
    lastOrder: ReturnType<typeof findLastOrderForSlot>;
    suggestionVis: ReturnType<typeof getSlotSuggestionVisibility>;
    activeReorderItems: ReorderOrderItem[];
    reorderEval: ReturnType<typeof evaluateReorderAvailability> | null;
    showReorderSuggestion: boolean;
  };
  reduceMotion: boolean;
  ferrisDisabled: boolean;
  isDark: boolean;
  colors: AppThemeColors;
  styles: HomeStyles;
  favoritesSet: Set<string>;
  totalHeaderHeight: number;
  pinnedHeight: number;
  safeTop: number;
  safeBottom: number;
  keyboardHeight: number;
  hasCartItems: boolean;
  windowHeight: number;
  listViewportHeight: number;
  activeSlotIdxVal: SharedValue<number>;
  scrollYReanim: SharedValue<number>;
  lastScrollY: SharedValue<number>;
  headerClampVal: SharedValue<number>;
  collapsibleHeightVal: SharedValue<number>;
  canCollapseHeaderVal: SharedValue<boolean>;
  headerSettleStyle: any;
  isRefreshing: boolean;
  onRefresh: () => void;
  nativeScrollGesture: NativeGesture;
  pullDistance: SharedValue<number>;
  registerListRef: (slotId: SessionId, el: FlatList<any> | null) => void;
  onActiveContentSizeChange: (h: number) => void;
  onDismissReorder: (orderId: string) => void;
  onReorderAddToCart: (entries: Array<{ orderItem: ReorderOrderItem; menuItem: any }>) => void;
  onToggleFavorite: (rawName: string) => void;
  onAddToCart: (item: any) => void;
  onRemoveFromCart: (item: any) => void;
}

const SlotPagerPage = React.memo(function SlotPagerPage({
  slotId,
  slotIndex,
  slotTitle,
  pagerWidth,
  isActivePage,
  shimmerActive,
  isPageLoading,
  page,
  reduceMotion,
  ferrisDisabled,
  isDark,
  colors,
  styles,
  favoritesSet,
  totalHeaderHeight,
  pinnedHeight,
  safeTop,
  safeBottom,
  keyboardHeight,
  hasCartItems,
  windowHeight,
  listViewportHeight,
  activeSlotIdxVal,
  scrollYReanim,
  lastScrollY,
  headerClampVal,
  collapsibleHeightVal,
  canCollapseHeaderVal,
  headerSettleStyle,
  isRefreshing,
  onRefresh,
  nativeScrollGesture,
  pullDistance,
  registerListRef,
  onActiveContentSizeChange,
  onDismissReorder,
  onReorderAddToCart,
  onToggleFavorite,
  onAddToCart,
  onRemoveFromCart,
}: SlotPagerPageProps) {
  const [showOpenOutOfStock, setShowOpenOutOfStock] = useState(false);
  const openTargetExpandedRef = useRef(false);

  const pageScrollY = useSharedValue(0);
  const pageLastScrollY = useSharedValue(0);
  const listHeightVal = useSharedValue(
    listViewportHeight > 0 ? listViewportHeight : Math.max(480, windowHeight - 120),
  );

  useEffect(() => {
    if (listViewportHeight > 0) {
      listHeightVal.value = listViewportHeight;
    }
  }, [listHeightVal, listViewportHeight]);

  const { pullGesture: pagePullGesture } = useJellyPullToRefresh({
    scrollY: pageScrollY,
    refreshing: isRefreshing,
    onRefresh,
    enabled: isActivePage,
    nativeScrollGesture,
    externalPullDistance: pullDistance,
  });

  // Sync scrollYReanim & lastScrollY accurately when this slot becomes active
  useEffect(() => {
    if (isActivePage) {
      scrollYReanim.value = pageScrollY.value;
      lastScrollY.value = pageScrollY.value;
    }
  }, [isActivePage, lastScrollY, pageScrollY, scrollYReanim]);

  // GPU-only dropdown animation (opacity + subtle translateY, 180ms, no height thrash)
  const dropdownRevealProgress = useSharedValue(0);
  const chevronProgress = useSharedValue(0);

  // Cold-open content crossfade (160ms) when transitioning from skeleton -> live content
  const prevPageLoadingRef = useRef(isPageLoading);
  const contentRevealOpacity = useSharedValue(1);
  useEffect(() => {
    const wasLoading = prevPageLoadingRef.current;
    prevPageLoadingRef.current = isPageLoading;
    if (wasLoading && !isPageLoading && !reduceMotion) {
      contentRevealOpacity.value = 0;
      contentRevealOpacity.value = withTiming(1, {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      contentRevealOpacity.value = 1;
    }
  }, [contentRevealOpacity, isPageLoading, reduceMotion]);

  const contentRevealStyle = useAnimatedStyle(() => ({
    opacity: contentRevealOpacity.value,
    transform: [{ translateY: reduceMotion ? 0 : pullDistance.value }],
  }));

  // Soft 160ms fade-in only if reorder suggestion arrives asynchronously
  const prevReorderVisibleRef = useRef(page.showReorderSuggestion);
  const reorderFadeOpacity = useSharedValue(page.showReorderSuggestion ? 1 : 0);
  useEffect(() => {
    const wasVisible = prevReorderVisibleRef.current;
    prevReorderVisibleRef.current = page.showReorderSuggestion;
    if (!page.showReorderSuggestion) {
      reorderFadeOpacity.value = 0;
      return;
    }
    if (!wasVisible && !reduceMotion) {
      reorderFadeOpacity.value = 0;
      reorderFadeOpacity.value = withTiming(1, {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      reorderFadeOpacity.value = 1;
    }
  }, [page.showReorderSuggestion, reduceMotion, reorderFadeOpacity]);

  const reorderFadeStyle = useAnimatedStyle(() => ({
    opacity: reorderFadeOpacity.value,
  }));

  const openBuckets = useMemo(() => {
    if (isPageLoading || page.closed) {
      return {
        inStock: EMPTY_LIST_ITEMS,
        outOfStock: EMPTY_LIST_ITEMS,
      };
    }
    const inStock = page.filtered.filter((item) => item.stockQty > 0);
    const outOfStock = page.filtered.filter((item) => item.stockQty <= 0);
    return { inStock, outOfStock };
  }, [isPageLoading, page.closed, page.filtered]);

  const pageDisplayItems = useMemo(() => {
    if (isPageLoading || page.closed) return EMPTY_LIST_ITEMS;
    if (openBuckets.outOfStock.length === 0) {
      return openBuckets.inStock;
    }
    const toggleRow = {
      __soldOutToggle: true,
      pid: '__sold_out_toggle__',
      count: openBuckets.outOfStock.length,
      expanded: showOpenOutOfStock,
    };
    return showOpenOutOfStock
      ? [...openBuckets.inStock, toggleRow, ...openBuckets.outOfStock]
      : [...openBuckets.inStock, toggleRow];
  }, [isPageLoading, openBuckets, page.closed, showOpenOutOfStock]);

  useEffect(() => {
    if (isActivePage && scrollYReanim.value <= 1) {
      pageScrollY.value = 0;
      pageLastScrollY.value = 0;
    }
  }, [isActivePage, pageLastScrollY, pageScrollY, scrollYReanim]);

  useEffect(() => {
    if (pageDisplayItems.length === 0) {
      pageScrollY.value = 0;
      pageLastScrollY.value = 0;
      if (isActivePage) {
        scrollYReanim.value = 0;
      }
    }
  }, [isActivePage, pageDisplayItems.length, pageLastScrollY, pageScrollY, scrollYReanim]);

  const onPageScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      const y = event.contentOffset.y;
      pageScrollY.value = y;
      const dy = y - pageLastScrollY.value;
      pageLastScrollY.value = y;
      if (activeSlotIdxVal.value !== slotIndex) return;
      scrollYReanim.value = y;
      if (!canCollapseHeaderVal.value) {
        headerClampVal.value = 0;
        lastScrollY.value = y;
        return;
      }
      lastScrollY.value = y;
      const maxH = Math.max(1, collapsibleHeightVal.value);
      if (y <= 0) {
        headerClampVal.value = 0;
      } else {
        const next = headerClampVal.value + dy;
        headerClampVal.value = Math.max(0, Math.min(maxH, next));
      }
    },
  });

  const toggleOpenOutOfStock = useCallback(() => {
    const next = !openTargetExpandedRef.current;
    openTargetExpandedRef.current = next;
    startTransition(() => {
      setShowOpenOutOfStock(next);
    });
  }, []);

  const listExtraData = useMemo(
    () => ({ favoritesSet, isDark, showOpenOutOfStock }),
    [favoritesSet, isDark, showOpenOutOfStock],
  );

  const handleListRef = useCallback(
    (el: FlatList<any> | null) => {
      registerListRef(slotId, el);
    },
    [registerListRef, slotId],
  );

  const keyExtractor = useCallback(
    (item: any, index: number) =>
      String(item.pid || item.meitid || item.ides || item.name || `row_${index}`),
    [],
  );

  const renderPageItem = useCallback(
    ({ item, index }: { item: any; index: number }) => {
      if (item.__soldOutToggle) {
        return (
          <SoldOutToggleRow
            count={item.count}
            expanded={Boolean(item.expanded)}
            accentColor={colors.accent}
            textSecondaryColor={colors.textSecondary}
            styles={styles}
            onToggle={toggleOpenOutOfStock}
          />
        );
      }

      const isFav = isFavoriteItem(item, favoritesSet);
      return (
        <FerrisMenuCard
          index={index}
          scrollYVal={pageScrollY}
          viewportHeightVal={listHeightVal}
          headerClampVal={headerClampVal}
          totalHeaderHeight={totalHeaderHeight}
          safeBottom={safeBottom}
          reduceMotion={reduceMotion}
          ferrisDisabled={ferrisDisabled}
          activeSlotIdxVal={activeSlotIdxVal}
          slotIndex={slotIndex}
          item={item}
          isFav={isFav}
          isDark={isDark}
          styles={styles}
          onToggleFavorite={onToggleFavorite}
          onAddToCart={onAddToCart}
          onRemoveFromCart={onRemoveFromCart}
        />
      );
    },
    [
      colors.accent,
      colors.textSecondary,
      favoritesSet,
      ferrisDisabled,
      headerClampVal,
      activeSlotIdxVal,
      slotIndex,
      isDark,
      listHeightVal,
      onAddToCart,
      onRemoveFromCart,
      onToggleFavorite,
      pageScrollY,
      reduceMotion,
      safeBottom,
      styles,
      toggleOpenOutOfStock,
      totalHeaderHeight,
    ],
  );

  const listHeaderElement = useMemo(
    () => (
      <View>
        {!isPageLoading && !page.closed && page.showReorderSuggestion && page.lastOrder && page.reorderEval && page.reorderEval.status !== 'out-of-stock' && (
          <Reanimated.View style={reorderFadeStyle}>
            <View style={styles.reorderCard}>
              <AccentWashGradient
                id="reorderCardGrad"
                accentHex={colors.accentFallbackHex}
                isDark={isDark}
              />
              <View style={styles.reorderCenterCol}>
                <Text style={styles.reorderLabel}>{page.lastOrder.relativeLabel}</Text>
                <Text style={styles.reorderSummary} numberOfLines={2}>
                  {page.activeReorderItems
                    .map((it) => `${it.quantity}× ${toDisplayTitleCase(it.name)}`)
                    .join(', ')}
                </Text>
              </View>
              <View style={styles.reorderActionsRight}>
                <ScalePressable
                  style={styles.reorderIconBtn}
                  haptic="light"
                  onPress={() =>
                    page.reorderEval &&
                    onReorderAddToCart(page.reorderEval.availableItems)
                  }
                  accessibilityLabel="Reorder Now"
                >
                  <Ionicons name="cart" size={18} color={colors.onAccent} />
                </ScalePressable>
                <ScalePressable
                  style={styles.reorderCloseBtnRight}
                  haptic="light"
                  onPress={() =>
                    page.lastOrder && onDismissReorder(page.lastOrder.order.orderId)
                  }
                  hitSlop={{ top: 10, bottom: 10, left: 8, right: 10 }}
                  accessibilityLabel="Dismiss reorder suggestion"
                >
                  <Ionicons name="close" size={15} color={colors.textMuted} />
                </ScalePressable>
              </View>
            </View>
          </Reanimated.View>
        )}
        {page.closed && !isPageLoading && (
          <View style={{ paddingHorizontal: 16, paddingTop: 28, paddingBottom: 16, alignItems: 'center' }}>
            <SlotUnavailable
              failed={page.failed}
              iconColor={colors.textSecondary}
              styles={styles}
              onRetry={onRefresh}
            />
          </View>
        )}
      </View>
    ),
    [
      colors.accentFallbackHex,
      colors.onAccent,
      colors.textMuted,
      colors.textSecondary,
      isDark,
      isPageLoading,
      onDismissReorder,
      onReorderAddToCart,
      page.activeReorderItems,
      page.failed,
      onRefresh,
      page.closed,
      page.lastOrder,
      page.reorderEval,
      page.showReorderSuggestion,
      reorderFadeStyle,
      styles,
    ],
  );

  const listEmptyElement = useMemo(
    () =>
      isPageLoading ? (
        page.closed ? (
          <View style={{ paddingTop: 4 }}>
            {page.lastOrder && (
              <View
                style={[
                  styles.reorderCard,
                  { justifyContent: 'space-between', paddingVertical: 14 },
                ]}
              >
                <ShimmerSkeleton width={18} height={18} borderRadius={9} active={shimmerActive} />
                <View style={{ flex: 1, alignItems: 'center', gap: 7, marginHorizontal: 10 }}>
                  <ShimmerSkeleton width="54%" height={11} borderRadius={6} active={shimmerActive} />
                  <ShimmerSkeleton width="76%" height={13} borderRadius={6} active={shimmerActive} />
                </View>
                <ShimmerSkeleton width={34} height={34} borderRadius={12} active={shimmerActive} />
              </View>
            )}
            <View style={{ alignItems: 'center', paddingTop: 28, paddingBottom: 16 }}>
              <ShimmerSkeleton width={68} height={68} borderRadius={34} active={shimmerActive} />
              <View style={{ height: 18 }} />
              <ShimmerSkeleton width={124} height={24} borderRadius={999} active={shimmerActive} />
              <View style={{ height: 12 }} />
              <ShimmerSkeleton width={184} height={22} borderRadius={8} active={shimmerActive} />
              <View style={{ height: 8 }} />
              <ShimmerSkeleton width={224} height={13} borderRadius={6} active={shimmerActive} />
              <View style={{ height: 22 }} />
              <ShimmerSkeleton width={158} height={40} borderRadius={999} active={shimmerActive} />
            </View>
          </View>
        ) : (
          <View style={{ paddingTop: 4 }}>
            <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
              <ShimmerSkeleton width={112} height={24} borderRadius={999} active={shimmerActive} />
            </View>
            {[0, 1, 2].map((idx) => (
              <View
                key={idx}
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: 16,
                  marginHorizontal: 16,
                  marginBottom: 10,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  overflow: 'hidden',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12 }}>
                  <ShimmerSkeleton width={68} height={68} borderRadius={12} active={shimmerActive} />
                  <View style={{ flex: 1, marginLeft: 12, gap: 8 }}>
                    <ShimmerSkeleton width="68%" height={14} borderRadius={7} active={shimmerActive} />
                    <ShimmerSkeleton width="42%" height={11} borderRadius={6} active={shimmerActive} />
                    <ShimmerSkeleton width="32%" height={11} borderRadius={6} active={shimmerActive} />
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 10, marginLeft: 8 }}>
                    <ShimmerSkeleton width={38} height={14} borderRadius={6} active={shimmerActive} />
                    <ShimmerSkeleton width={64} height={32} borderRadius={10} active={shimmerActive} />
                  </View>
                </View>
                <View
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    backgroundColor: colors.elevated,
                  }}
                >
                  <ShimmerSkeleton width="36%" height={10} borderRadius={5} active={shimmerActive} />
                </View>
              </View>
            ))}
          </View>
        )
      ) : page.closed ? null : (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>No matching items found</Text>
        </View>
      ),
    [colors.border, colors.elevated, colors.surface, isPageLoading, page.closed, page.lastOrder, shimmerActive, styles],
  );

  const listContentContainerStyle = useMemo(
    () => [
      styles.listContent,
      {
        flexGrow: 1,
        paddingTop: totalHeaderHeight + 4,
        paddingBottom:
          keyboardHeight > 0
            ? keyboardHeight + 96
            : hasCartItems
              ? safeBottom + 172
              : safeBottom + 108,
      },
    ],
    [hasCartItems, keyboardHeight, safeBottom, styles.listContent, totalHeaderHeight],
  );

  return (
    <View style={{ width: pagerWidth, height: '100%' }}>
      <GestureDetector gesture={pagePullGesture}>
        <Reanimated.View style={[{ flex: 1 }, contentRevealStyle]}>
        <GestureDetector gesture={nativeScrollGesture}>
        <FerrisAnimatedFlatList
          ref={handleListRef}
          style={{ flex: 1 }}
          data={pageDisplayItems}
          extraData={listExtraData}
          CellRendererComponent={FerrisHomeCellRenderer}
          keyExtractor={keyExtractor}
          renderItem={renderPageItem}
          onScroll={onPageScroll}
          scrollEventThrottle={16}
          onContentSizeChange={(_, h) => {
            if (isActivePage) {
              onActiveContentSizeChange(Math.round(h));
            }
          }}
          bounces={false}
          overScrollMode="never"
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={7}
          maxToRenderPerBatch={6}
          updateCellsBatchingPeriod={40}
          windowSize={5}
          ListHeaderComponent={listHeaderElement}
          ListEmptyComponent={listEmptyElement}
          contentContainerStyle={listContentContainerStyle}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
        </GestureDetector>
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
});

export default function HomeScreen() {
  const { isDark, isAmoled, colors } = useAppTheme();
  const visualEffects = useVisualEffects();
  const styles = useMemo(
    () => createStyles(isDark, colors, isAmoled, visualEffects === 'balanced'),
    [isDark, colors, isAmoled, visualEffects],
  );
  const router = useRouter();
  const { showDialog } = useThemedDialog();
  const showDialogRef = useRef(showDialog);
  showDialogRef.current = showDialog;
  const insets = useSafeAreaInsets();
  const safeTop = Math.max(insets.top, Platform.OS === 'android' ? 24 : 0);
  const safeBottom = Math.max(insets.bottom, 12);
  const demoMode = useDemoMode();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceFailed, setBalanceFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [isResumeSyncing, setIsResumeSyncing] = useState(false);
  const [selectedSession, setSelectedSession] = useState<string | null>(() => {
    if (isDemoMode()) return DEMO_OPEN_SLOT_ID;
    const hour = new Date().getHours();
    if (hour < 11) return '1';
    if (hour < 15) return '2';
    if (hour < 18) return '3';
    return '4';
  });
  const selectedSessionRef = useRef<string | null>(null);
  selectedSessionRef.current = selectedSession;
  const activeSlotIndexRef = useRef<number>(
    Math.max(0, SESSIONS.findIndex((s) => s.id === selectedSession)),
  );
  const currentSlotIdx = SESSIONS.findIndex((s) => s.id === selectedSession);
  if (currentSlotIdx >= 0) {
    activeSlotIndexRef.current = currentSlotIdx;
  }
  const [committedSlotId, setCommittedSlotId] = useState<SessionId | null>(null);
  const committedSlotIdRef = useRef<SessionId | null>(null);
  committedSlotIdRef.current = committedSlotId;
  const hasManualSlotSelectionRef = useRef(false);
  const didInitialAutoSelectRef = useRef(false);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const initialLoadDoneRef = useRef(false);
  initialLoadDoneRef.current = initialLoadDone;
  type SlotMenuState = {
    items: any[];
    loaded: boolean;
    /** The last request failed and there was no earlier menu to keep showing. */
    failed: boolean;
    hasExplicitInStock: boolean;
    hasAnyInStock: boolean;
  };
  const [slotMenuById, setSlotMenuById] = useState<Record<SessionId, SlotMenuState>>({
    '1': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
    '2': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
    '3': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
    '4': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
  });
  const slotMenuByIdRef = useRef(slotMenuById);
  slotMenuByIdRef.current = slotMenuById;
  const [loadingItems, setLoadingItems] = useState(true);
  const [cart, setCart] = useState<any>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const searchInputRef = useRef<TextInput>(null);
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const flatListRefs = useRef<Partial<Record<SessionId, FlatList<any> | null>>>({});
  const [collapsibleHeight, setCollapsibleHeight] = useState(112);
  const [pinnedHeight, setPinnedHeight] = useState(96);
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const [listContentHeight, setListContentHeight] = useState(0);
  const [isOffline, setIsOffline] = useState(false);
  const [includeToday, setIncludeToday] = useState(true);
  const [showBalancePref, setShowBalancePref] = useState(false);
  const [allowanceEndDay, setAllowanceEndDay] = useState<number | null>(null);
  const [nickname, setNickname] = useState('');
  const [weatherBadge, setWeatherBadge] = useState<{ emoji: string; temp?: number } | null>(null);
  const [historyOrders, setHistoryOrders] = useState<ReorderHistoryOrder[]>([]);
  const historyOrdersRef = useRef<ReorderHistoryOrder[]>([]);
  historyOrdersRef.current = historyOrders;
  const [reorderItemsByOrderId, setReorderItemsByOrderId] = useState<Record<string, ReorderOrderItem[]>>({});
  const reorderItemsByOrderIdRef = useRef<Record<string, ReorderOrderItem[]>>({});
  reorderItemsByOrderIdRef.current = reorderItemsByOrderId;
  const [dismissedReorderOrderIds, setDismissedReorderOrderIds] = useState<Record<string, boolean>>({});
  const fetchedReorderOrderIdsRef = useRef<Set<string>>(new Set());
  const fetchMenuSeqRef = useRef(0);
  const slotLastFetchedAtRef = useRef<Partial<Record<SessionId, number>>>({});
  const inFlightSlotFetchRef = useRef<Partial<Record<SessionId, Promise<void>>>>({});
  const [isHomeFocused, setIsHomeFocused] = useState(true);
  const isHomeFocusedRef = useRef(true);
  isHomeFocusedRef.current = isHomeFocused;
  const isSearchOpenRef = useRef(false);
  isSearchOpenRef.current = isSearchOpen;
  const [isAppActive, setIsAppActive] = useState(() => AppState.currentState === 'active');
  const [windowBoundaryTick, setWindowBoundaryTick] = useState(0);
  const [pollResetNonce, setPollResetNonce] = useState(0);
  const slotItemsCacheRef = useRef<Partial<Record<SessionId, { items: any[]; closed: boolean }>>>({});
  const prevCommittedSlotRef = useRef<SessionId | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const favoritesRef = useRef<string[]>([]);
  favoritesRef.current = favorites;
  const cartRef = useRef<any>(cart);
  cartRef.current = cart;
  useLayoutEffect(() => publishCart(cart), [cart]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [customFilters, setCustomFilters] = useState<CustomFilterChip[]>(() => [
    ...DEFAULT_CUSTOM_FILTERS,
  ]);
  const [activeCustomFilterId, setActiveCustomFilterId] = useState<string | null>(null);
  const [dietaryFilter, setDietaryFilter] = useState<DietaryFilter>('all');
  const [privacyBalance, setPrivacyBalance] = useState(false);
  const reduceMotion = useReduceMotion();
  // UI-thread Reanimated scroll & motion drivers
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [measuredPagerWidth, setMeasuredPagerWidth] = useState(0);
  const pagerWidth = measuredPagerWidth > 0 ? measuredPagerWidth : windowWidth;
  const slotPagerRef = useRef<any>(null);
  const slotPagerScrollX = useSharedValue(0);
  const isSlotPagerScrolling = useSharedValue(false);
  const isSlotPagerScrollingRef = useRef(false);
  const isUserDraggingSlotPagerRef = useRef(false);
  const activeSlotIdxVal = useSharedValue(1);
  const scrollYReanim = useSharedValue(0);
  const lastScrollY = useSharedValue(0);
  const headerClampVal = useSharedValue(0);
  const totalHeaderHeightVal = useSharedValue(220);
  const pinnedHeaderHeightVal = useSharedValue(132);
  const bottomDockReserveVal = useSharedValue(90);
  const collapsibleHeightVal = useSharedValue(112);
  const canCollapseHeaderVal = useSharedValue(false);
  const viewportHeightVal = useSharedValue(windowHeight || 780);
  const onRefreshRef = useRef<() => void>(() => {});
  const triggerHomeRefresh = useCallback(() => {
    onRefreshRef.current();
  }, []);
  const slotNativeScrollGestures = useMemo(
    () => SESSIONS.map(() => Gesture.Native()),
    [],
  );
  const pullDistance = useSharedValue(0);
  const animatedKeyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true,
    isNavigationBarTranslucentAndroid: true,
  });
  const searchFocusProgress = useSharedValue(0);
  const searchPromptProgress = useSharedValue(0);
  const searchPressScale = useSharedValue(1);
  const searchOverlayOpacity = useSharedValue(0);
  const cartBarPopScale = useSharedValue(1);
  const slotContentOpacity = useSharedValue(1);

  const headerSettleStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: reduceMotion ? 0 : pullDistance.value }],
  }));

  const floatingHeaderAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: canCollapseHeaderVal.value ? -headerClampVal.value : 0 }],
  }));

  const collapsibleOpacityAnimStyle = useAnimatedStyle(() => {
    if (!canCollapseHeaderVal.value) return { opacity: 1 };
    const maxFade = Math.max(1, collapsibleHeightVal.value * 0.72);
    return {
      opacity: interpolate(headerClampVal.value, [0, maxFade], [1, 0], Extrapolation.CLAMP),
    };
  });

  const searchPromptAnimStyle = useAnimatedStyle(() => ({
    opacity: searchPromptProgress.value,
    transform: [
      { translateY: interpolate(searchPromptProgress.value, [0, 1], [16, 0]) },
      { scale: interpolate(searchPromptProgress.value, [0, 1], [0.97, 1]) },
    ],
  }));

  const searchOverlayAnimStyle = useAnimatedStyle(() => ({
    opacity: searchOverlayOpacity.value,
  }));

  const searchDockAnimStyle = useAnimatedStyle(() => {
    const kbH = animatedKeyboard.height.value;
    return {
      transform: [{ translateY: -Math.max(0, kbH > 0 ? kbH - Math.max(0, safeBottom - 4) : 0) }],
    };
  });

  const searchPressAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: searchPressScale.value }],
  }));

  const menuSlotAnimStyle = useAnimatedStyle(() => ({
    width: interpolate(searchFocusProgress.value, [0, 1], [48, 0]),
    opacity: interpolate(searchFocusProgress.value, [0, 0.7], [1, 0]),
    marginRight: interpolate(searchFocusProgress.value, [0, 1], [8, 0]),
    transform: [{ scale: interpolate(searchFocusProgress.value, [0, 1], [1, 0.35]) }],
    overflow: 'hidden',
  }));

  const qrSlotAnimStyle = useAnimatedStyle(() => ({
    width: interpolate(searchFocusProgress.value, [0, 1], [48, 0]),
    opacity: interpolate(searchFocusProgress.value, [0, 0.7], [1, 0]),
    marginLeft: interpolate(searchFocusProgress.value, [0, 1], [8, 0]),
    transform: [{ scale: interpolate(searchFocusProgress.value, [0, 1], [1, 0.35]) }],
    overflow: 'hidden',
  }));

  const qrDotOpacity = useSharedValue(1);
  const qrDotAnimStyle = useAnimatedStyle(() => ({
    opacity: qrDotOpacity.value,
  }));

  const cartBarAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(searchFocusProgress.value, [0, 0.5], [1, 0]),
    transform: [
      { translateY: interpolate(searchFocusProgress.value, [0, 1], [0, 24]) },
      { scale: cartBarPopScale.value },
    ],
  }));
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [tabsTrackWidth, setTabsTrackWidth] = useState(0);
  const tabSlideAnim = useRef(new Animated.Value(0)).current;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerOpenRef = useRef(false);
  const touchingAccountCardRef = useRef(false);
  const [accountSheetVisible, setAccountSheetVisible] = useState(false);
  const [autoUpdateResult, setAutoUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateModalVisible, setUpdateModalVisible] = useState(false);
  const [pendingCrash, setPendingCrash] = useState<PendingCrashInfo | null>(null);
  const [crashModalVisible, setCrashModalVisible] = useState(false);
  const crashModalActiveRef = useRef(false);
  const deferredAutoUpdateRef = useRef<UpdateCheckResult | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<StoredAccount[]>(() => getSavedAccounts());
  const [accountToastText, setAccountToastText] = useState<string | null>(null);
  const accountToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [accountRenderTick, setAccountRenderTick] = useState(0);
  const drawerX = useSharedValue(-DRAWER_WIDTH);
  const dragStartRef = useRef(-DRAWER_WIDTH);

  const showAccountToast = useCallback((text: string) => {
    setAccountToastText(text);
    if (accountToastTimerRef.current) {
      clearTimeout(accountToastTimerRef.current);
    }
    accountToastTimerRef.current = setTimeout(() => {
      setAccountToastText(null);
      accountToastTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (accountToastTimerRef.current) {
        clearTimeout(accountToastTimerRef.current);
        accountToastTimerRef.current = null;
      }
    };
  }, []);

  const refreshSavedAccounts = useCallback(() => {
    setSavedAccounts(getSavedAccounts());
  }, []);

  const slotContentAnimStyle = useAnimatedStyle(() => ({
    opacity: slotContentOpacity.value,
  }));

  const drawerBackdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(drawerX.value, [-DRAWER_WIDTH, 0], [0, 0.52], Extrapolation.CLAMP),
  }));

  const drawerPanelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drawerX.value }],
  }));

  const openDrawer = useCallback(() => {
    hapticDetent();
    refreshSavedAccounts();
    drawerOpenRef.current = true;
    setDrawerOpen(true);
    if (reduceMotion) {
      drawerX.value = 0;
      return;
    }
    drawerX.value = withSpring(0, { damping: 22, stiffness: 260, mass: 0.8 });
  }, [drawerX, reduceMotion, refreshSavedAccounts]);

  const closeDrawer = useCallback(
    (afterClose?: () => void) => {
      drawerOpenRef.current = false;
      setDrawerOpen(false);
      if (reduceMotion) {
        drawerX.value = -DRAWER_WIDTH;
        afterClose?.();
        return;
      }
      drawerX.value = withTiming(-DRAWER_WIDTH, {
        duration: 240,
        easing: Easing.bezier(0.32, 0, 0.24, 1),
      });
      if (afterClose) {
        // Overlap navigation ~60ms into the 240ms GPU close so Home doesn't flash in between.
        setTimeout(() => {
          afterClose();
        }, 60);
      }
    },
    [drawerX, reduceMotion],
  );

  const navigation = useNavigation();
  const navigateFromDrawer = useCallback(
    (route: '/history' | '/insights' | '/settings') => {
      router.push(route);
    },
    [router],
  );

  useEffect(() => {
    let rafId: number | null = null;
    const unsub = (navigation as any).addListener('transitionEnd', () => {
      if (!navigation.isFocused()) {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          drawerOpenRef.current = false;
          setDrawerOpen(false);
          drawerX.value = -DRAWER_WIDTH;
        });
      }
    });
    return () => {
      unsub();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [drawerX, navigation]);

  const drawerPanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gs) =>
        drawerOpenRef.current &&
        !touchingAccountCardRef.current &&
        Math.abs(gs.dx) > 16 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderTerminationRequest: () => true,
      onPanResponderGrant: () => {
        dragStartRef.current = drawerX.value;
      },
      onPanResponderMove: (_, gs) => {
        const next = Math.max(-DRAWER_WIDTH, Math.min(0, dragStartRef.current + gs.dx));
        drawerX.value = next;
      },
      onPanResponderRelease: (_, gs) => {
        const projected = dragStartRef.current + gs.dx;
        if (gs.vx < -0.4 || projected < -DRAWER_WIDTH * 0.35) {
          closeDrawer();
        } else {
          openDrawer();
        }
      },
      onPanResponderTerminate: () => {
        openDrawer();
      },
    }),
  ).current;

  useEffect(() => {
    if (!drawerOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDrawer();
      return true;
    });
    return () => sub.remove();
  }, [drawerOpen, closeDrawer]);


  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(state => {
      setIsOffline(state.isConnected === false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const crashTimer = setTimeout(() => {
      void (async () => {
        try {
          const crash = await peekPendingCrash();
          if (cancelled || !crash) return;
          crashModalActiveRef.current = true;
          setPendingCrash(crash);
          setCrashModalVisible(true);
          setUpdateModalVisible(false);
        } catch {
          // Non-fatal
        }
      })();
    }, 2000);

    return () => {
      cancelled = true;
      clearTimeout(crashTimer);
    };
  }, []);

  const handleCloseCrashModal = useCallback(() => {
    setCrashModalVisible(false);
    setPendingCrash(null);
    crashModalActiveRef.current = false;
    void clearPendingCrash();
    const deferred = deferredAutoUpdateRef.current;
    if (deferred) {
      deferredAutoUpdateRef.current = null;
      setTimeout(() => {
        setAutoUpdateResult(deferred);
        setUpdateModalVisible(true);
      }, 350);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const net = await NetInfo.fetch();
          if (cancelled || !net.isConnected || net.isInternetReachable === false) {
            return;
          }
          const due = await shouldRunAutoUpdateCheck();
          if (cancelled || !due) return;

          const result = await checkForUpdates();
          if (result.status !== 'error') {
            await markAutoUpdateCheckDone();
          }
          if (cancelled || !result.hasUpdate) return;

          const skippedVersion = await getSkippedUpdateVersion();
          if (cancelled) return;

          if (
            result.isForceUpdate ||
            (result.latestVersion && result.latestVersion !== skippedVersion)
          ) {
            if (crashModalActiveRef.current) {
              deferredAutoUpdateRef.current = result;
            } else {
              setAutoUpdateResult(result);
              setUpdateModalVisible(true);
            }
          }
        } catch {
          // Swallow background auto-check errors silently
        }
      })();
    }, 3000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const performCycleSwitch = useCallback(
    async (target: StoredAccount) => {
      const targetKey = (target.regNo || target.internalId).trim();
      const res = await switchAccount(targetKey);
      if (!res.ok) {
        showDialog({
          title: 'Cannot Switch Account',
          message: res.error ?? 'Please try again.',
          tone: 'warning',
        });
        return;
      }
      hapticConfirm();
      refreshSavedAccounts();
      const label = formatDisplayName(target.name, '') || target.regNo || 'account';
      showAccountToast(`Switched to ${label}`);
    },
    [refreshSavedAccounts, showAccountToast, showDialog],
  );

  const cycleAccount = useCallback(
    (direction: 1 | -1) => {
      const list = getSavedAccounts();
      if (list.length < 2) return;
      const active = getActiveAccount();
      const activeKey = active ? (active.regNo || active.internalId).trim() : '';
      const idx = Math.max(
        0,
        list.findIndex((a) => (a.regNo || a.internalId).trim() === activeKey),
      );
      const nextIdx = (idx + direction + list.length) % list.length;
      const target = list[nextIdx];
      if (!target) return;

      const safety = canSwitchAccount();
      if (!safety.ok) {
        showDialog({
          title: 'Cannot Switch Right Now',
          message: 'Finish your active checkout before switching accounts.',
          tone: 'warning',
        });
        return;
      }

      void performCycleSwitch(target);
    },
    [performCycleSwitch, showDialog],
  );

  const accountCardSwipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(savedAccounts.length > 1)
        .activeOffsetX([-18, 18])
        .failOffsetY([-16, 16])
        .onBegin(() => {
          touchingAccountCardRef.current = true;
        })
        .onEnd((e) => {
          if (Math.abs(e.translationX) >= 45) {
            runOnJS(cycleAccount)(e.translationX < 0 ? 1 : -1);
          }
        })
        .onFinalize(() => {
          touchingAccountCardRef.current = false;
        }),
    [cycleAccount, savedAccounts.length],
  );

  const handleSignOut = async () => {
    const list = getSavedAccounts();
    const active = getActiveAccount();
    const activeKey = active ? (active.regNo || active.internalId).trim() : '';

    if (list.length > 1 && active && activeKey) {
      const safety = canSwitchAccount();
      if (!safety.ok) {
        showDialog({
          title: 'Cannot Sign Out Right Now',
          message: 'Finish your active checkout before signing out.',
          tone: 'warning',
        });
        return;
      }
      const nextCandidate = list.find((a) => (a.regNo || a.internalId).trim() !== activeKey);
      const curName = formatDisplayName(active.name, nickname) || active.regNo;
      const nextName = nextCandidate
        ? formatDisplayName(nextCandidate.name, '') || nextCandidate.regNo
        : 'your next account';

      showDialog({
        title: 'Sign Out of Account?',
        message: `Sign out of ${curName}? You'll switch to ${nextName}.`,
        tone: 'danger',
        actions: [
          { label: 'Cancel', variant: 'secondary' },
          {
            label: 'Sign Out',
            variant: 'danger',
            onPress: () => {
              void (async () => {
                let switchedTo: StoredAccount | null = null;
                const { nextActiveRegNo } = await removeAccount(activeKey, {
                  onActivated: async (acct) => {
                    switchedTo = acct;
                  },
                });
                if (nextActiveRegNo && switchedTo) {
                  const res = await switchAccount(nextActiveRegNo);
                  if (res.ok) {
                    hapticConfirm();
                    refreshSavedAccounts();
                    const lbl = formatDisplayName((switchedTo as StoredAccount).name, '') || nextActiveRegNo;
                    showAccountToast(`Switched to ${lbl}`);
                  }
                } else {
                  await clearSessionAsync();
                  router.replace('/');
                }
              })();
            },
          },
        ],
      });
      return;
    }

    const safety = canSwitchAccount();
    if (!safety.ok) {
      showDialog({
        title: 'Cannot Sign Out Right Now',
        message: 'Finish your active checkout before signing out.',
        tone: 'warning',
      });
      return;
    }
    const curName = active ? formatDisplayName(active.name, nickname) || active.regNo : 'this account';
    showDialog({
      title: 'Sign Out?',
      message: `Are you sure you want to sign out of ${curName}?`,
      tone: 'danger',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        {
          label: 'Sign Out',
          variant: 'danger',
          onPress: () => {
            void (async () => {
              await clearSessionAsync();
              router.replace('/');
            })();
          },
        },
      ],
    });
  };

  useEffect(() => {
    void loadFavorites().then(setFavorites);
    void loadCustomFilters().then(setCustomFilters);
    void AsyncStorage.getItem(PRIVACY_BALANCE_KEY)
      .then((raw) => {
        const enabled = raw === 'true';
        setPrivacyBalance(enabled);
        setPrivacyModeCache(enabled);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (ev) => {
      setKeyboardHeight(ev.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
      if (searchQueryRef.current.trim().length === 0) {
        setIsSearchFocused(false);
        searchInputRef.current?.blur();
      }
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const handleTogglePrivacyBalance = () => {
    hapticTap();
    setPrivacyBalance((prev) => {
      const next = !prev;
      setPrivacyModeCache(next);
      void AsyncStorage.setItem(PRIVACY_BALANCE_KEY, next ? 'true' : 'false').catch(() => {});
      return next;
    });
  };

  const handleToggleFavorite = useCallback((rawName: string) => {
    hapticTap();
    void toggleFavoriteName(favoritesRef.current, rawName).then((saved) => {
      setFavorites(saved);
    });
  }, []);

  // Load cached/live order history silently via shared ordersStore
  const sharedOrdersState = useOrdersStore();
  useEffect(() => {
    const session = getSession();
    if (!session.internalId) return;
    void ordersStore.refresh(session.internalId);
  }, []);
  useEffect(() => {
    if (sharedOrdersState.orders.length > 0) {
      setHistoryOrders(sharedOrdersState.orders as ReorderHistoryOrder[]);
    }
  }, [sharedOrdersState.orders]);

  const activeSlotId = (selectedSession || committedSlotId || '2') as SessionId;
  const syncedNow = useMemo(
    () => getSyncedUtcDate(),
    [committedSlotId, demoMode, initialLoadDone, isHomeFocused, windowBoundaryTick],
  );
  const computeSlotClosed = useCallback(
    (slotId: SessionId, state: SlotMenuState, now: Date): boolean => {
      const slotClosedLocally = getSlotCountdownStatus(slotId, now).state !== 'open';
      if (!state.loaded) return slotClosedLocally;
      return (
        state.items.length === 0 ||
        !state.hasAnyInStock ||
        (slotClosedLocally && !state.hasExplicitInStock)
      );
    },
    [],
  );
  const items = slotMenuById[activeSlotId]?.items ?? [];
  const sessionNotOpen = computeSlotClosed(
    activeSlotId,
    slotMenuById[activeSlotId],
    syncedNow,
  );
  const fetchMenuRef = useRef<
    ((sessionNo: string, isPullToRefresh?: boolean, forceRefresh?: boolean) => Promise<void>) | null
  >(null);

  // Prefetch item lists for recent successful orders in the active slot AND the latest order of every slot
  // so switching meal tabs never drops the suggestion card for a frame.
  useEffect(() => {
    const slotOrders = historyOrders
      .filter(
        (ord) =>
          Boolean(ord.orderId) &&
          isSuccessOrderStatus(ord.status) &&
          inferMealSlot({ sname: ord.sname, time: ord.time }) === activeSlotId,
      )
      .slice(0, 16);

    const candidateOrderIds = new Set<string>(slotOrders.map((o) => o.orderId));
    const nowForSlots = getSyncedUtcDate();
    for (const sess of SESSIONS) {
      const lastForSess = findLastOrderForSlot(historyOrders, sess.id as SessionId, nowForSlots);
      if (lastForSess?.order.orderId) {
        candidateOrderIds.add(lastForSess.order.orderId);
      }
    }

    const missing = [...candidateOrderIds].filter((id) => !fetchedReorderOrderIdsRef.current.has(id));
    if (missing.length === 0) return undefined;

    // Waits until the screen has settled, then commits every result at once: a commit per order
    // would re-render Home up to 20 times while the user starts scrolling.
    const timer = setTimeout(() => {
      const switchEpoch = getAccountSwitchEpoch();
      for (const id of missing) fetchedReorderOrderIdsRef.current.add(id);
      const loaded: Record<string, ReorderOrderItem[]> = {};
      void forEachLimited(missing, 3, async (orderId) => {
        const items = toReorderItems(await api.getOrderItems(orderId));
        if (items.length > 0) loaded[orderId] = items;
      }).then(() => {
        if (getAccountSwitchEpoch() !== switchEpoch || Object.keys(loaded).length === 0) return;
        startTransition(() => setReorderItemsByOrderId((prev) => ({ ...prev, ...loaded })));
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [activeSlotId, historyOrders]);

  const slotPurchaseStats = useMemo(() => {
    const map = new Map<string, ItemPurchaseStat>();
    for (const ord of historyOrders) {
      if (!ord.orderId || !isSuccessOrderStatus(ord.status)) continue;
      if (inferMealSlot({ sname: ord.sname, time: ord.time }) !== activeSlotId) continue;
      const orderItems = reorderItemsByOrderId[ord.orderId];
      if (!orderItems || orderItems.length === 0) continue;
      const parsed = parseOrderDate(ord.date);
      const mins = parseTimeMinutes(ord.time) ?? 0;
      const ts = parsed
        ? new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 0, mins).getTime()
        : 0;
      for (const oi of orderItems) {
        const key = normalizeItemName(oi.name);
        if (!key) continue;
        const prev = map.get(key) ?? { count: 0, lastPurchasedMs: 0 };
        map.set(key, {
          count: prev.count + (Number(oi.quantity) || 1),
          lastPurchasedMs: Math.max(prev.lastPurchasedMs, ts),
        });
      }
    }
    return map;
  }, [activeSlotId, historyOrders, reorderItemsByOrderId]);
  const hasOrderedSlotToday = React.useMemo(
    () => hasOrderForSlotToday(historyOrders, activeSlotId, syncedNow),
    [historyOrders, activeSlotId, syncedNow],
  );
  const lastOrderForSlot = React.useMemo(
    () => findLastOrderForSlot(historyOrders, activeSlotId, syncedNow),
    [historyOrders, activeSlotId, syncedNow],
  );
  const slotSuggestionVisibility = React.useMemo(
    () => getSlotSuggestionVisibility(activeSlotId, syncedNow, hasOrderedSlotToday),
    [activeSlotId, syncedNow, hasOrderedSlotToday],
  );

  const activeReorderItems = lastOrderForSlot
    ? reorderItemsByOrderId[lastOrderForSlot.order.orderId] ?? []
    : [];
  const reorderEval = React.useMemo(
    () => (activeReorderItems.length > 0 ? evaluateReorderAvailability(activeReorderItems, items) : null),
    [activeReorderItems, items],
  );

  const handleReorderAddToCart = useCallback((
    entries: Array<{ orderItem: ReorderOrderItem; menuItem: any }>,
  ) => {
    if (entries.length === 0) return;
    const newCart = { ...cartRef.current };
    for (const { orderItem, menuItem } of entries) {
      const pid = menuItem.pid;
      if (!pid) continue;
      const existing = newCart[pid] || { ...menuItem, quantity: 0 };
      const maxStock =
        menuItem.stockQty !== undefined && menuItem.stockQty < 999 ? menuItem.stockQty : 20;
      newCart[pid] = {
        ...existing,
        quantity: Math.min(maxStock, existing.quantity + Math.max(1, orderItem.quantity)),
      };
    }
    cartRef.current = newCart;
    setCart(newCart);
    updateCart(newCart);
    showDialogRef.current({
      title: 'Added to Cart',
      message: `Added ${entries.length} item(s) to your cart.`,
      tone: 'success',
    });
  }, []);



  // Fetch internet time offset in background on mount (offline short-circuit + unmount cleanup)
  useEffect(() => {
    if (isDemoMode()) return undefined;
    let active = true;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    void NetInfo.fetch()
      .then((net) => {
        if (!active || net.isConnected === false) return;
        timeoutId = setTimeout(() => controller.abort(), 5000);
        return fetch('https://timeapi.io/api/Time/current/zone?timeZone=Asia/Kolkata', {
          signal: controller.signal,
        })
          .then((res) => res.json())
          .then((data) => {
            if (!active) return;
            if (timeoutId) clearTimeout(timeoutId);
            const internetStr = `${data.year}-${data.month.toString().padStart(2, '0')}-${data.day.toString().padStart(2, '0')}T${data.hour.toString().padStart(2, '0')}:${data.minute.toString().padStart(2, '0')}:${data.seconds.toString().padStart(2, '0')}+05:30`;
            const internetTime = new Date(internetStr).getTime();
            const localTime = Date.now();
            setTimeOffset(internetTime - localTime);
          });
      })
      .catch(() => {
        if (timeoutId) clearTimeout(timeoutId);
      });

    return () => {
      active = false;
      if (timeoutId) clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  const lastBalanceFetchRef = useRef<number>(0);

  const fetchBalance = useCallback(async (force = false) => {
    const switchEpoch = getAccountSwitchEpoch();
    try {
      lastBalanceFetchRef.current = Date.now();
      const session = getSession();
      const snap = walletStore.getSnapshot();
      if (snap.loaded && snap.balance !== null) {
        const cachedBal = formatBalance(snap.balance);
        setBalance((prev) => (prev === null ? cachedBal : prev));
      }
      const nextNumeric = await walletStore.refresh(session.regNo, { force });
      if (getAccountSwitchEpoch() !== switchEpoch) return;
      if (nextNumeric !== null) {
        const nextBal = formatBalance(nextNumeric);
        setBalance((prev) => (prev === nextBal ? prev : nextBal));
        setBalanceFailed(false);
      } else {
        setBalanceFailed(true);
      }
    } catch (e) {
      if (getAccountSwitchEpoch() !== switchEpoch) return;
      console.error(e);
      setBalanceFailed(true);
    }
  }, []);

  const hasFocusedOnceRef = useRef(false);
  const syncSlotFromPagerRef = useRef<((nextSlotId: SessionId) => void) | null>(null);
  const returnToLiveSlotAndReload = useCallback(() => {
    const istNow = new Date(getSyncedUtcDate().getTime() + 330 * 60 * 1000);
    const hour = istNow.getUTCHours();
    const liveSlotId: SessionId = isDemoMode()
      ? DEMO_OPEN_SLOT_ID
      : hour < 11 ? '1' : hour < 15 ? '2' : hour < 18 ? '3' : '4';
    const liveIdx = SESSIONS.findIndex((s) => s.id === liveSlotId);

    if (liveIdx >= 0 && pagerWidth > 0) {
      slotPagerRef.current?.scrollTo({
        x: liveIdx * pagerWidth,
        animated: false,
      });
      slotPagerScrollX.value = liveIdx * pagerWidth;
    }
    syncSlotFromPagerRef.current?.(liveSlotId);
    headerClampVal.value = 0;
    scrollYReanim.value = 0;
    flatListRefs.current[liveSlotId]?.scrollToOffset({
      offset: 0,
      animated: true,
    });

    const session = getSession();
    setIsResumeSyncing(true);
    void Promise.allSettled([
      fetchMenuRef.current?.(liveSlotId, false, true) ?? Promise.resolve(),
      fetchBalance(true),
      session.internalId
        ? ordersStore.refresh(session.internalId, { force: true })
        : Promise.resolve(),
    ]).finally(() => {
      setIsResumeSyncing(false);
    });
  }, [fetchBalance, headerClampVal, pagerWidth, scrollYReanim, slotPagerScrollX]);

  const returnToLiveSlotAndReloadRef = useRef(returnToLiveSlotAndReload);
  returnToLiveSlotAndReloadRef.current = returnToLiveSlotAndReload;

  const appStateRef = useRef(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      setIsAppActive(nextState === 'active');
      if (
        (prev === 'background' || prev === 'inactive') &&
        nextState === 'active' &&
        initialLoadDoneRef.current
      ) {
        if (isHomeFocusedRef.current && !isSearchOpenRef.current) {
          const curSlot = (committedSlotIdRef.current ?? selectedSessionRef.current ?? '1') as SessionId;
          revalidateSlotIfStaleRef.current?.(curSlot);
        }
        returnToLiveSlotAndReloadRef.current();
      }
    });
    return () => sub.remove();
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      const isReturningFromScreen = hasFocusedOnceRef.current;
      hasFocusedOnceRef.current = true;

      const nextCart = getCart();
      setCart((prev: any) => {
        if (prev === nextCart) return prev;
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(nextCart);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev[k]?.quantity === nextCart[k]?.quantity)
        ) {
          return prev;
        }
        return nextCart;
      });

      let cancelled = false;
      let settled = false;
      let rafId: number | null = null;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let unsubTransition: (() => void) | null = null;
      let interactionTask: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;

      const runPostTransitionWork = () => {
        if (settled || cancelled) return;
        settled = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        unsubTransition?.();
        unsubTransition = null;

        rafId = requestAnimationFrame(() => {
          if (cancelled) return;
          setIsHomeFocused(true);

          if (isReturningFromScreen && initialLoadDoneRef.current) {
            returnToLiveSlotAndReloadRef.current();
          }

          const needsReload = getNeedsBalanceReload();
          if (needsReload) {
            setBalance(null);
            setNeedsBalanceReload(false);
          }

          interactionTask = InteractionManager.runAfterInteractions(() => {
            if (cancelled) return;
            void loadFavorites().then((loaded) => {
              if (cancelled) return;
              setFavorites((prev) => {
                if (prev.length === loaded.length && prev.every((v, i) => v === loaded[i])) {
                  return prev;
                }
                return loaded;
              });
            });
            void loadCustomFilters().then((loaded) => {
              if (cancelled) return;
              setCustomFilters(loaded);
              setActiveCustomFilterId((prev) =>
                prev && loaded.some((c) => c.id === prev && c.enabled) ? prev : null,
              );
            });

            if (needsReload || Date.now() - lastBalanceFetchRef.current > 60_000) {
              void fetchBalance();
            }
            if (needsReload) {
              const sid = getSession().internalId;
              if (sid) void ordersStore.refresh(sid, { force: true });
            }
          });
        });
      };

      if (isReturningFromScreen) {
        unsubTransition = (navigation as any).addListener('transitionEnd', runPostTransitionWork);
        fallbackTimer = setTimeout(runPostTransitionWork, 350);
      } else {
        runPostTransitionWork();
      }

      return () => {
        cancelled = true;
        setIsHomeFocused(false);
        unsubTransition?.();
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        if (rafId !== null) cancelAnimationFrame(rafId);
        interactionTask?.cancel();
      };
    }, [fetchBalance, navigation])
  );

  const fetchMenu = useCallback(async (sessionNo: string, isPullToRefresh = false, forceRefresh = false) => {
    const sid = sessionNo as SessionId;
    const existingInFlight = inFlightSlotFetchRef.current[sid];
    if (existingInFlight && !isPullToRefresh) {
      return existingInFlight;
    }

    const reqSeq = ++fetchMenuSeqRef.current;
    const isSlotSwitch =
      committedSlotIdRef.current !== null && committedSlotIdRef.current !== sid;
    if (!isPullToRefresh && !isSlotSwitch && !slotMenuByIdRef.current[sid]?.loaded) {
      setLoadingItems(true);
    }

    // Preload the target slot's last-order items in parallel so the suggestion card commits in the same frame.
    const ordersSnap = (
      historyOrdersRef.current.length > 0
        ? historyOrdersRef.current
        : (ordersStore.getSnapshot().orders as ReorderHistoryOrder[])
    );
    const targetLastOrder = findLastOrderForSlot(ordersSnap, sid, getSyncedUtcDate());
    const targetLastOrderId = targetLastOrder?.order.orderId;
    const orderItemsPromise: Promise<Record<string, ReorderOrderItem[]> | null> =
      targetLastOrderId && !reorderItemsByOrderIdRef.current[targetLastOrderId]
        ? Promise.race([
            api
              .getOrderItems(targetLastOrderId)
              .then((res) => {
                if (!Array.isArray(res)) return null;
                const mapped = toReorderItems(res);
                return mapped.length > 0 ? { [targetLastOrderId]: mapped } : null;
              })
              .catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 250)),
          ])
        : Promise.resolve(null);

    const switchEpoch = getAccountSwitchEpoch();
    let runFetch: Promise<void> | undefined;
    runFetch = (async () => {
      try {
        const session = getSession();
        const date = getInternetDate();
        const dateStr = `${date.getDate().toString().padStart(2, '0')}-${MONTH_NAMES[date.getMonth()]}-${date.getFullYear()}`;

        const [res, prefetchedOrderItems] = await Promise.all([
          api.getMenu(sessionNo, session.internalId, dateStr, forceRefresh),
          orderItemsPromise,
        ]);
        if (getAccountSwitchEpoch() !== switchEpoch) return;

        const rawMapped = mapMenuResponse(res, { withImages: !isDemoMode() });

        const hasExplicitInStock = rawMapped.some(
          (it: any) => it.StockQty !== undefined && Number(it.StockQty) > 0,
        );
        const hasAnyInStock = rawMapped.some((it: any) => Number(it.stockQty ?? 0) > 0);
        const slotClosedLocally =
          getSlotCountdownStatus(sid, getSyncedUtcDate()).state !== 'open';
        const nextSessionNotOpen =
          rawMapped.length === 0 || !hasAnyInStock || (slotClosedLocally && !hasExplicitInStock);
        const slotItems = rawMapped;

        slotLastFetchedAtRef.current[sid] = Date.now();
        slotItemsCacheRef.current[sid] = {
          items: slotItems,
          closed: nextSessionNotOpen,
        };
        setSlotMenuById((prev) => {
          const next = keepIfEqual(prev[sid], {
            items: reuseUnchangedItems(prev[sid].items, slotItems),
            loaded: true,
            failed: false,
            hasExplicitInStock,
            hasAnyInStock,
          });
          return next === prev[sid] ? prev : { ...prev, [sid]: next };
        });
        if (sid === (selectedSessionRef.current as SessionId) || committedSlotIdRef.current === null) {
          committedSlotIdRef.current = sid;
          setCommittedSlotId(sid);
        }
        if (prefetchedOrderItems) {
          setReorderItemsByOrderId((prev) => ({ ...prev, ...prefetchedOrderItems }));
        }
        if (reqSeq === fetchMenuSeqRef.current) {
          setLoadingItems(false);
        }
      } catch (e) {
        console.error(e);
        if (getAccountSwitchEpoch() !== switchEpoch) return;
        // Keep showing the last menu; only a meal that never loaded falls back to the error state
        if (!slotMenuByIdRef.current[sid]?.loaded || slotMenuByIdRef.current[sid]?.failed) {
          const fallbackItems: any[] = [];
          slotItemsCacheRef.current[sid] = { items: fallbackItems, closed: true };
          setSlotMenuById((prev) => ({
            ...prev,
            [sid]: {
              items: fallbackItems,
              loaded: true,
              failed: true,
              hasExplicitInStock: false,
              hasAnyInStock: false,
            },
          }));
        }
        if (sid === (selectedSessionRef.current as SessionId) || committedSlotIdRef.current === null) {
          committedSlotIdRef.current = sid;
          setCommittedSlotId(sid);
        }
        if (reqSeq === fetchMenuSeqRef.current) {
          setLoadingItems(false);
        }
      } finally {
        if (inFlightSlotFetchRef.current[sid] === runFetch) {
          delete inFlightSlotFetchRef.current[sid];
        }
      }
    })();

    inFlightSlotFetchRef.current[sid] = runFetch;
    return runFetch;
  }, []);
  fetchMenuRef.current = fetchMenu;

  const revalidateSlotIfStale = useCallback(
    (slotId: SessionId) => {
      const lastAt = slotLastFetchedAtRef.current[slotId] ?? 0;
      const isSlotOpen = getSlotCountdownStatus(slotId, getSyncedUtcDate()).state === 'open';
      const staleMs = isSlotOpen ? 10_000 : 60_000;
      if (lastAt === 0 || Date.now() - lastAt > staleMs) {
        void fetchMenu(slotId, false, true);
      }
    },
    [fetchMenu],
  );
  const revalidateSlotIfStaleRef = useRef(revalidateSlotIfStale);
  revalidateSlotIfStaleRef.current = revalidateSlotIfStale;

  // =========================================================================
  // ALGORITHM: Instant Local Time-Based Session Detection
  // =========================================================================
  // Mathematically deduces the current active dining session instantly based on device time.
  const getInstantActiveSession = () => {
    if (isDemoMode()) return DEMO_OPEN_SLOT_ID;
    const hour = new Date().getHours();
    if (hour < 11) return '1'; // Midnight - 10:59 AM (Breakfast)
    if (hour < 15) return '2'; // 11:00 AM - 2:59 PM (Lunch)
    if (hour < 18) return '3'; // 3:00 PM - 5:59 PM (Snacks)
    return '4';                // 6:00 PM - 11:59 PM (Dinner)
  };

  useEffect(() => {
    let active = true;
    let weatherTimer: ReturnType<typeof setTimeout> | null = null;
    const weatherCtrl = new AbortController();

    void getIncludeTodayPref().then((pref) => {
      if (active) setIncludeToday(pref);
    });
    void getAllowanceEndDayPref().then((endDay) => {
      if (active) setAllowanceEndDay(endDay);
    });
    void getNicknamePref().then((nick) => {
      if (active) setNickname(nick);
    });
    void fetchBalance();

    // Non-blocking weather emoji fetch for VIT Chennai (offline short-circuit + cleanup)
    if (!isDemoMode()) {
      void NetInfo.fetch()
        .then((net) => {
          if (!active || net.isConnected === false) return;
          weatherTimer = setTimeout(() => weatherCtrl.abort(), 3000);
          return fetch(
            'https://api.open-meteo.com/v1/forecast?latitude=12.8406&longitude=80.1534&current=weather_code,is_day,temperature_2m',
            { signal: weatherCtrl.signal },
          )
            .then((r) => r.json())
            .then((d) => {
              if (!active) return;
              if (weatherTimer) clearTimeout(weatherTimer);
              const cur = d?.current;
              if (cur && typeof cur.weather_code === 'number') {
                setWeatherBadge({
                  emoji: weatherCodeToEmoji(cur.weather_code, cur.is_day !== 0),
                  temp: typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m) : undefined,
                });
              }
            });
        })
        .catch(() => {
          if (weatherTimer) clearTimeout(weatherTimer);
        });
    }

    const init = async () => {
      if (didInitialAutoSelectRef.current || hasManualSlotSelectionRef.current) return;
      didInitialAutoSelectRef.current = true;
      setLoadingItems(true);
      const target = getInstantActiveSession();
      if (!hasManualSlotSelectionRef.current) {
        setSelectedSession(target);
      }
      const sess = getSession();
      if (sess.internalId) {
        await Promise.race([
          ordersStore.refresh(sess.internalId),
          new Promise((resolve) => setTimeout(resolve, 250)),
        ]);
        const snapOrders = ordersStore.getSnapshot().orders as ReorderHistoryOrder[];
        if (active && snapOrders.length > 0) {
          historyOrdersRef.current = snapOrders;
          setHistoryOrders(snapOrders);
        }
      }
      if (!hasManualSlotSelectionRef.current) {
        await fetchMenu(target, true);
      }
      if (active) setInitialLoadDone(true);
    };
    void init();

    return () => {
      active = false;
      if (weatherTimer) clearTimeout(weatherTimer);
      weatherCtrl.abort();
    };
  }, [fetchBalance, fetchMenu]);

  // Background-warm all 4 meal slots into slotItemsCacheRef after initial Home mount
  const prefetchedSlotsRef = useRef(false);
  useEffect(() => {
    if (!initialLoadDone || prefetchedSlotsRef.current) return;
    prefetchedSlotsRef.current = true;
    const task = InteractionManager.runAfterInteractions(() => {
      const session = getSession();
      if (!session.internalId) return;
      const date = getInternetDate();
      const dateStr = `${date.getDate().toString().padStart(2, '0')}-${MONTH_NAMES[date.getMonth()]}-${date.getFullYear()}`;
      const missingSlots = SESSIONS.map((s) => s.id as SessionId).filter(
        (id) => !slotItemsCacheRef.current[id],
      );
      if (missingSlots.length === 0) return;

      void Promise.allSettled(
        missingSlots.map(async (slotId) => {
          const res = await api.getMenu(slotId, session.internalId, dateStr, false);
          const rawMapped = mapMenuResponse(res, { withImages: !isDemoMode() });
          const hasExplicitInStock = rawMapped.some(
            (it: any) => it.StockQty !== undefined && Number(it.StockQty) > 0,
          );
          const hasAnyInStock = rawMapped.some((it: any) => Number(it.stockQty ?? 0) > 0);
          const slotClosedLocally =
            getSlotCountdownStatus(slotId, getSyncedUtcDate()).state !== 'open';
          const closed =
            rawMapped.length === 0 || !hasAnyInStock || (slotClosedLocally && !hasExplicitInStock);
          const slotItems = rawMapped;
          if (!slotItemsCacheRef.current[slotId]) {
            slotItemsCacheRef.current[slotId] = { items: slotItems, closed };
          }
          setSlotMenuById((prev) =>
            prev[slotId].loaded
              ? prev
              : {
                  ...prev,
                  [slotId]: {
                    items: slotItems,
                    loaded: true,
                    failed: false,
                    hasExplicitInStock,
                    hasAnyInStock,
                  },
                },
          );
        }),
      );
    });
    return () => task.cancel();
  }, [initialLoadDone]);

  const onRefresh = async () => {
    hapticMedium();
    setRefreshing(true);
    setSearchQuery('');
    await Promise.all([
      fetchBalance(true),
      ordersStore.refresh(getSession().internalId, { force: true }),
      fetchMenu(selectedSession || '1', true, true),
      new Promise(resolve => setTimeout(resolve, 450)),
    ]);
    const freshMenu = slotItemsCacheRef.current[(selectedSession || '1') as SessionId]?.items ?? [];
    const fittedCart = fitCartToStock(cartRef.current, freshMenu);
    if (fittedCart !== cartRef.current) {
      cartRef.current = fittedCart;
      setCart(fittedCart);
      updateCart(fittedCart);
      showDialogRef.current({
        title: 'Cart Updated',
        message: 'Some items in your cart sold out, so their quantities were reduced.',
        tone: 'warning',
      });
    }
    setRefreshing(false);
    setPollResetNonce((n) => n + 1);
  };
  onRefreshRef.current = () => {
    void onRefresh();
  };

  const addToCart = useCallback((item: any) => {
    const prev = cartRef.current;
    const current = prev[item.pid] || { ...item, quantity: 0 };

    // Honor the frontend limit if explicitly set by backend (below 999)
    if (item.stockQty !== undefined && item.stockQty < 999 && current.quantity >= item.stockQty) {
      showDialogRef.current({
        title: 'Stock Limit Reached',
        message: `You cannot add more than ${item.stockQty} of this item.`,
        tone: 'warning',
      });
      return;
    }

    const newCart = { ...prev, [item.pid]: { ...current, quantity: current.quantity + 1 } };
    cartRef.current = newCart;
    setCart(newCart);
    updateCart(newCart);
  }, []);

  const removeFromCart = useCallback((item: any) => {
    const prev = cartRef.current;
    const current = prev[item.pid];
    if (!current || current.quantity === 0) return;
    const newCart = { ...prev };
    if (current.quantity === 1) {
      delete newCart[item.pid];
    } else {
      newCart[item.pid] = { ...current, quantity: current.quantity - 1 };
    }
    cartRef.current = newCart;
    setCart(newCart);
    updateCart(newCart);
  }, []);

  const cartTotalItems = Object.values(cart).reduce((sum: number, item: any) => sum + item.quantity, 0);
  const cartTotalPrice = Object.values(cart).reduce((sum: number, item: any) => sum + (item.quantity * item.rt), 0);

  const prevCartItemsRef = useRef(cartTotalItems);
  useEffect(() => {
    if (cartTotalItems > 0 && cartTotalItems !== prevCartItemsRef.current) {
      cartBarPopScale.value = withSequence(
        withTiming(1.055, { duration: 90 }),
        withSpring(1, { damping: 12, stiffness: 280 }),
      );
    }
    prevCartItemsRef.current = cartTotalItems;
  }, [cartBarPopScale, cartTotalItems]);

  // Calculate daily allowance up to selected cutoff date (or end of month)
  const numericBalance = parseFloat(balance?.replace(/[^0-9.]/g, '') || '0');
  const today = new Date();
  const currentDay = today.getDate();
  const { remainingDays, effectiveEndDay, daysInMonth } = calculateAllowanceRemainingDays(
    today,
    includeToday,
    allowanceEndDay,
  );
  const dailyAllowance = balance
    ? (numericBalance > 0 && remainingDays > 0 ? (numericBalance / remainingDays).toFixed(2) : '0.00')
    : '0.00';
  const hasCustomEndDay = allowanceEndDay !== null && effectiveEndDay < daysInMonth;

  const activeOrdersCount = React.useMemo(() => {
    const nowRef = getSyncedUtcDate();
    return sharedOrdersState.orders.filter((ord) => isActiveOrder(ord, nowRef)).length;
  }, [sharedOrdersState.orders]);

  const hasActiveQrOrder = activeOrdersCount > 0;

  useEffect(() => {
    if (!hasActiveQrOrder || reduceMotion || !isHomeFocused || !isAppActive) {
      cancelAnimation(qrDotOpacity);
      qrDotOpacity.value = 1;
      return;
    }
    qrDotOpacity.value = 1;
    qrDotOpacity.value = withRepeat(
      withSequence(
        withTiming(0.45, { duration: 700, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }),
      ),
      2,
      false,
    );
    return () => {
      cancelAnimation(qrDotOpacity);
    };
  }, [hasActiveQrOrder, isAppActive, isHomeFocused, qrDotOpacity, reduceMotion]);

  // Reset in-memory slot caches and reload when toggling Demo Mode ON or OFF
  const prevDemoModeRef = useRef(demoMode);
  useEffect(() => {
    if (prevDemoModeRef.current === demoMode) return;
    prevDemoModeRef.current = demoMode;

    slotItemsCacheRef.current = {};
    slotLastFetchedAtRef.current = {};
    inFlightSlotFetchRef.current = {};
    reorderItemsByOrderIdRef.current = {};
    setReorderItemsByOrderId({});
    setSlotMenuById({
      '1': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
      '2': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
      '3': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
      '4': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
    });
    setCart(getCart());
    setBalance(null);

    const targetSlot = (demoMode ? DEMO_OPEN_SLOT_ID : getInstantActiveSession()) as SessionId;
    syncSlotFromPagerRef.current?.(targetSlot);
    const idx = SESSIONS.findIndex((s) => s.id === targetSlot);
    if (idx >= 0 && pagerWidth > 0) {
      slotPagerRef.current?.scrollTo({ x: idx * pagerWidth, animated: false });
      slotPagerScrollX.value = idx * pagerWidth;
    }

    void fetchBalance(true);
    const sess = getSession();
    if (sess.internalId) {
      void ordersStore.refresh(sess.internalId, { force: true }).then((ords) => {
        const list = (ords as ReorderHistoryOrder[]) ?? [];
        historyOrdersRef.current = list;
        setHistoryOrders(list);
      });
    }
    void fetchMenu(targetSlot, false, true);
  }, [demoMode, fetchBalance, fetchMenu, pagerWidth, slotPagerScrollX]);

  useEffect(() => {
    if (balance === null || isDemoMode()) return;
    void updateActiveAccountBalanceSnapshot(
      numericBalance,
      Number.parseFloat(dailyAllowance) || 0,
    );
    void syncQuickMessWidget({
      dailyAllowance,
      walletBalance: balance,
      privacyMode: privacyBalance,
    });
  }, [balance, numericBalance, dailyAllowance, allowanceEndDay, includeToday, privacyBalance]);

  useEffect(() => {
    const unsub = registerAccountSwitchListener(() => {
      setAccountRenderTick((t) => t + 1);
      refreshSavedAccounts();

      // Clear local slot & reorder caches before reloading new account data in place
      slotItemsCacheRef.current = {};
      slotLastFetchedAtRef.current = {};
      inFlightSlotFetchRef.current = {};
      reorderItemsByOrderIdRef.current = {};
      setReorderItemsByOrderId({});
      setSlotMenuById({
        '1': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
        '2': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
        '3': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
        '4': { items: [], loaded: false, failed: false, hasExplicitInStock: false, hasAnyInStock: false },
      });
      setCart(getCart());
      setBalance(null);
      setHistoryOrders([]);
      historyOrdersRef.current = [];

      // Reload per-account preferences
      void loadFavorites().then(setFavorites);
      void loadCustomFilters().then(setCustomFilters);
      void getIncludeTodayPref().then(setIncludeToday);
      void getAllowanceEndDayPref().then(setAllowanceEndDay);
      void getNicknamePref().then(setNickname);

      const switchEpoch = getAccountSwitchEpoch();
      const sess = getSession();
      void fetchBalance(true);
      if (sess.internalId) {
        void ordersStore.refresh(sess.internalId, { force: true }).then((ords) => {
          if (getAccountSwitchEpoch() !== switchEpoch) return;
          const list = (ords as ReorderHistoryOrder[]) ?? [];
          historyOrdersRef.current = list;
          setHistoryOrders(list);
        });
      }
      const targetSlot = (selectedSessionRef.current || getInstantActiveSession()) as SessionId;
      void fetchMenu(targetSlot, false, true);
    });
    return unsub;
  }, [fetchBalance, fetchMenu, refreshSavedAccounts]);

  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const calendarCells = useMemo<(number | null)[]>(() => {
    const firstWeekdayOfMonth = new Date(currentYear, currentMonth, 1).getDay();
    const cells: (number | null)[] = [
      ...Array(firstWeekdayOfMonth).fill(null),
      ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
    ];
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    return cells;
  }, [currentYear, currentMonth, daysInMonth]);
  const calendarStartDay = includeToday ? currentDay : currentDay + 1;

  const timeGreeting = getTimeGreeting(today.getHours());
  const greetingEmoji = weatherBadge?.emoji ?? timeGreeting.fallbackEmoji;
  const greetingTemp = weatherBadge?.temp !== undefined ? ` ${weatherBadge.temp}°C` : '';
  const activeAccountObj = getActiveAccount();
  const activeAccountKey = activeAccountObj
    ? (activeAccountObj.regNo || activeAccountObj.internalId).trim()
    : '';
  const displayName = useMemo(
    () => formatDisplayName(getSession().name, nickname),
    [nickname, accountRenderTick],
  );
  const homePace = React.useMemo(
    () =>
      computeSpendInsights({
        orders: historyOrders,
        now: getSyncedUtcDate(),
        dailyAllowance: Number.parseFloat(dailyAllowance) || 0,
      }),
    [historyOrders, dailyAllowance],
  );
  const homeRunway = React.useMemo(
    () =>
      computeBudgetRunway({
        walletBalance: numericBalance,
        avgDailySpend: homePace.avgDailySpend,
        remainingDays,
      }),
    [numericBalance, homePace.avgDailySpend, remainingDays],
  );

  const hasAlignedInitialPagerRef = useRef(false);
  useEffect(() => {
    const idx = SESSIONS.findIndex((s) => s.id === selectedSession);
    if (idx < 0) return;
    activeSlotIdxVal.value = idx;
    if (
      pagerWidth > 0 &&
      !hasManualSlotSelectionRef.current &&
      !isUserDraggingSlotPagerRef.current &&
      !isSlotPagerScrolling.value
    ) {
      hasAlignedInitialPagerRef.current = true;
      const targetX = idx * pagerWidth;
      slotPagerRef.current?.scrollTo({ x: targetX, animated: false });
      slotPagerScrollX.value = targetX;
    }
  }, [activeSlotIdxVal, isSlotPagerScrolling, pagerWidth, selectedSession, slotPagerScrollX]);

  const renderCollapsibleHeader = () => {
    return (
    <View style={styles.headerContainer}>
      <View style={styles.headerGridRow}>
        {/* Left column: greeting, name, and live slot countdown pill */}
        <View style={styles.headerLeftCol}>
          <View style={styles.heroGreetingBlock}>
            <Text style={styles.greeting}>
              {timeGreeting.label} {greetingEmoji}{greetingTemp}
            </Text>
            <Text style={styles.username} numberOfLines={1}>
              {displayName}
            </Text>
            <View style={styles.headerStatusInlineRow}>
              <SlotCountdownPill
                sessionId={activeSlotId}
                mode="header"
                styles={styles}
              />
            </View>
          </View>
        </View>

        {/* Right column: Wallet Card */}
        <View style={styles.walletCardV1}>
          <ScalePressable
            style={styles.walletCardTop}
            onPress={handleTogglePrivacyBalance}
            onLongPress={() => setShowBalancePref(true)}
            haptic="none"
            accessibilityLabel="Toggle Balance Privacy"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 }}>
              <Ionicons
                name={privacyBalance ? 'eye-off-outline' : 'eye-outline'}
                size={12}
                color={colors.textSecondary}
              />
              {balance !== null && !privacyBalance ? (
                <RollingNumber
                  value={balance}
                  lineHeight={21}
                  rollOnMount
                  textStyle={styles.balanceValue}
                />
              ) : (
                <Text style={styles.balanceValue}>
                  {balance !== null ? '₹••••' : balanceFailed ? 'Unavailable' : 'Loading...'}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' }}>
              {privacyBalance ? (
                <Text style={styles.dailyAllowanceText}>₹•••/d</Text>
              ) : balance !== null ? (
                <RollingNumber
                  value={`₹${Math.round(Number.parseFloat(dailyAllowance) || 0)}/d`}
                  lineHeight={16}
                  rollOnMount
                  textStyle={styles.dailyAllowanceText}
                />
              ) : (
                <Text style={styles.dailyAllowanceText}>₹••/d</Text>
              )}
              <Text style={styles.dailyAllowanceSubText}>
                {' '}• {remainingDays}d {hasCustomEndDay ? `→ ${MONTH_NAMES[today.getMonth()]} ${effectiveEndDay}` : 'left'}
              </Text>
            </View>
          </ScalePressable>
          {homePace.monthOrderCount > 0 && homePace.paceStatus !== 'NO_BUDGET' && (
            <ScalePressable
              onPress={() => router.push('/insights')}
              haptic="light"
              style={[
                styles.walletFooterStrip,
                homePace.paceStatus === 'OVER_PACE' ? styles.pacePillOver : styles.pacePillOk,
              ]}
            >
              <View
                style={[
                  styles.pacePillDot,
                  {
                    backgroundColor:
                      homePace.paceStatus === 'OVER_PACE' ? '#EF4444' : '#22C55E',
                  },
                ]}
              />
              <Text
                style={[
                  styles.walletFooterText,
                  homePace.paceStatus === 'OVER_PACE'
                    ? styles.pacePillTextOver
                    : styles.pacePillTextOk,
                ]}
              >
                {(() => {
                  const base = homePace.paceStatus === 'OVER_PACE' ? 'Over Spend' : 'On Track';
                  if (homeRunway.runwayDays === null || remainingDays <= 0) return base;
                  const diff = homeRunway.runwayDays - remainingDays;
                  if (diff < 0) return `${base} • ${Math.abs(diff)}d short`;
                  if (diff > 0) return `${base} • +${diff}d extra`;
                  return base;
                })()}
              </Text>
            </ScalePressable>
          )}
        </View>
      </View>
    </View>
    );
  };

  const syncSlotFromPager = useCallback(
    (nextSlotId: SessionId) => {
      const didSlotChange = committedSlotIdRef.current !== nextSlotId;
      isSlotPagerScrolling.value = false;
      isSlotPagerScrollingRef.current = false;
      hasManualSlotSelectionRef.current = true;
      const idx = SESSIONS.findIndex((s) => s.id === nextSlotId);
      if (idx >= 0) {
        activeSlotIdxVal.value = idx;
        activeSlotIndexRef.current = idx;
      }
      if (didSlotChange) {
        setSearchQuery('');
        setIsSearchOpen(false);
        setIsSearchFocused(false);
        searchInputRef.current?.blur();
        Keyboard.dismiss();
      }
      setSelectedSession(nextSlotId);
      committedSlotIdRef.current = nextSlotId;
      setCommittedSlotId(nextSlotId);
      if (didSlotChange) {
        if (isUserDraggingSlotPagerRef.current) hapticDetent();
        flatListRefs.current[nextSlotId]?.scrollToOffset({ offset: 0, animated: false });
        scrollYReanim.value = 0;
        lastScrollY.value = 0;
        pullDistance.value = 0;
      }
      headerClampVal.value = 0;
      setDismissedReorderOrderIds({});
      if (!slotMenuByIdRef.current[nextSlotId]?.loaded) {
        void fetchMenu(nextSlotId);
      } else {
        revalidateSlotIfStale(nextSlotId);
      }
    },
    [activeSlotIdxVal, fetchMenu, headerClampVal, lastScrollY, pullDistance, revalidateSlotIfStale, scrollYReanim],
  );
  syncSlotFromPagerRef.current = syncSlotFromPager;

  // Silent 15s foreground stock polling while viewing an open slot + meal-window boundary watcher
  useEffect(() => {
    if (isDemoMode()) return;
    const activeSid = committedSlotId;
    if (!activeSid || !initialLoadDone || !isHomeFocused || !isAppActive || isSearchOpen) {
      return;
    }
    const status = getSlotCountdownStatus(activeSid, getSyncedUtcDate());
    if (status.state === 'open') {
      const timer = setInterval(() => {
        if (
          appStateRef.current !== 'active' ||
          getSlotCountdownStatus(activeSid, getSyncedUtcDate()).state !== 'open' ||
          inFlightSlotFetchRef.current[activeSid] ||
          Date.now() - (slotLastFetchedAtRef.current[activeSid] ?? 0) < 12_000
        ) {
          return;
        }
        void fetchMenu(activeSid, false, true);
      }, 15_000);
      return () => clearInterval(timer);
    }

    if (status.state === 'upcoming') {
      if (status.minutesRemaining <= 2) {
        const boundaryCheck = setInterval(() => {
          if (getSlotCountdownStatus(activeSid, getSyncedUtcDate()).state === 'open') {
            clearInterval(boundaryCheck);
            setWindowBoundaryTick((t) => t + 1);
            void fetchMenu(activeSid, false, true);
          }
        }, 5_000);
        return () => clearInterval(boundaryCheck);
      }
      const wakeMs = Math.min(300_000, Math.max(15_000, (status.minutesRemaining - 1) * 60_000));
      const wakeTimer = setTimeout(() => {
        setWindowBoundaryTick((t) => t + 1);
      }, wakeMs);
      return () => clearTimeout(wakeTimer);
    }
  }, [
    committedSlotId,
    fetchMenu,
    initialLoadDone,
    isAppActive,
    isHomeFocused,
    isSearchOpen,
    pollResetNonce,
    windowBoundaryTick,
  ]);

  const registerListRef = useCallback((slotId: SessionId, el: FlatList<any> | null) => {
    flatListRefs.current[slotId] = el;
  }, []);

  const handleActiveContentSizeChange = useCallback(
    (rounded: number) => {
      if (Math.abs(rounded - listContentHeight) > 2) {
        setListContentHeight(rounded);
      }
    },
    [listContentHeight],
  );

  const handleDismissReorder = useCallback((orderId: string) => {
    setDismissedReorderOrderIds((prev) => ({
      ...prev,
      [orderId]: true,
    }));
  }, []);


  const onSlotPagerScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      isSlotPagerScrolling.value = true;
    },
    onScroll: (ev) => {
      slotPagerScrollX.value = ev.contentOffset.x;
    },
    onMomentumEnd: (ev) => {
      isSlotPagerScrolling.value = false;
      if (pagerWidth <= 0) return;
      const idx = Math.max(0, Math.min(SESSIONS.length - 1, Math.round(ev.contentOffset.x / pagerWidth)));
      activeSlotIdxVal.value = idx;
      const nextSlotId = SESSIONS[idx].id as SessionId;
      runOnJS(syncSlotFromPager)(nextSlotId);
    },
  });

  const innerTabsWidth = Math.max(0, tabsTrackWidth - 8);
  const slidingPillWidth = innerTabsWidth > 0 ? innerTabsWidth / SESSIONS.length : 0;
  const slidingTabPillStyle = useAnimatedStyle(() => {
    const progress =
      pagerWidth > 0
        ? Math.max(0, Math.min(SESSIONS.length - 1, slotPagerScrollX.value / pagerWidth))
        : 0;
    return {
      transform: [{ translateX: progress * slidingPillWidth }],
    };
  });

  const renderPinnedSlotTabs = () => {
    return (
      <View style={styles.pinnedTabsWrap}>
        <View
          style={styles.tabsContainer}
          onLayout={(ev) => {
            const w = ev.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - tabsTrackWidth) > 1) {
              setTabsTrackWidth(w);
            }
          }}
        >
          {slidingPillWidth > 0 && (
            <Reanimated.View
              style={[
                styles.slidingTabPill,
                { width: slidingPillWidth },
                slidingTabPillStyle,
              ]}
            />
          )}
          {SESSIONS.map((session, idx) => (
            <ScalePressable
              key={session.id}
              style={styles.tab}
              haptic="none"
              onPress={() => {
                if (selectedSession !== session.id) {
                  hapticToggleOn();
                  const nextSlotId = session.id as SessionId;
                  if (pagerWidth > 0) {
                    slotPagerRef.current?.scrollTo({
                      x: idx * pagerWidth,
                      animated: true,
                    });
                  }
                  syncSlotFromPager(nextSlotId);
                }
              }}
              disabled={!initialLoadDone}
            >
              <AnimatedSlotTabLabel
                title={session.title}
                index={idx}
                pagerWidth={pagerWidth}
                scrollXVal={slotPagerScrollX}
                activeColor={colors.onAccent}
                inactiveColor={colors.textSecondary}
                baseStyle={styles.tabText}
                isSelected={selectedSession === session.id}
              />
            </ScalePressable>
          ))}
        </View>
      </View>
    );
  };

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  // Silently cache discovered mess categories so Settings can offer quick-pick pills
  useEffect(() => {
    const discovered = extractMenuCategories(items);
    if (discovered.length > 0) {
      void mergeDiscoveredCategories(discovered);
    }
  }, [items]);

  const activeCustomFilter = useMemo(
    () =>
      activeCustomFilterId
        ? customFilters.find((c) => c.id === activeCustomFilterId && c.enabled) ?? null
        : null,
    [activeCustomFilterId, customFilters],
  );

  const hasActiveSearch = searchQuery.trim().length > 0;
  const isSearchMode = isSearchOpen || hasActiveSearch;

  const closeSearch = useCallback(() => {
    setSearchQuery('');
    setIsSearchOpen(false);
    setIsSearchFocused(false);
    searchInputRef.current?.blur();
    Keyboard.dismiss();
  }, []);

  useEffect(() => {
    if (!isSearchMode || drawerOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeSearch();
      return true;
    });
    return () => sub.remove();
  }, [closeSearch, drawerOpen, isSearchMode]);

  const searchExtraData = useMemo(
    () => ({ favoritesSet, isDark }),
    [favoritesSet, isDark],
  );

  const searchOverlayItems = useMemo(() => {
    if (!isSearchMode || !hasActiveSearch) return [];
    const activeItems = slotMenuById[activeSlotId]?.items ?? [];
    const ranked = sortFavoritesAndPurchaseRank(
      filterMenuItems(activeItems, {
        query: searchQuery,
        customFilter: activeCustomFilter,
        favoritesOnly,
        dietary: dietaryFilter,
        favoriteNames: favoritesSet,
      }),
      favoritesSet,
      slotPurchaseStats,
    );
    const inStock: any[] = [];
    const outOfStock: any[] = [];
    for (const item of ranked) {
      if (item.stockQty > 0) inStock.push(item);
      else outOfStock.push(item);
    }
    return [...inStock, ...outOfStock];
  }, [
    activeCustomFilter,
    activeSlotId,
    dietaryFilter,
    favoritesOnly,
    favoritesSet,
    hasActiveSearch,
    isSearchMode,
    searchQuery,
    slotMenuById,
    slotPurchaseStats,
  ]);

  const renderSearchItem = useCallback(
    ({ item }: { item: any }) => {
      const isFav = isFavoriteItem(item, favoritesSet);
      return (
        <HomeMenuCard
          item={item}
          isFav={isFav}
          isDark={isDark}
          styles={styles}
          onToggleFavorite={handleToggleFavorite}
          onAddToCart={addToCart}
          onRemoveFromCart={removeFromCart}
        />
      );
    },
    [addToCart, favoritesSet, handleToggleFavorite, isDark, removeFromCart, styles],
  );

  useEffect(() => {
    if (!committedSlotId) return;
    const prevSlot = prevCommittedSlotRef.current;
    prevCommittedSlotRef.current = committedSlotId;
    if (!prevSlot || prevSlot === committedSlotId || reduceMotion) {
      slotContentOpacity.value = 1;
      return;
    }
    slotContentOpacity.value = 0;
    slotContentOpacity.value = withTiming(1, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
  }, [committedSlotId, reduceMotion, slotContentOpacity]);

  const activeSlotTitle =
    SESSIONS.find((s) => s.id === activeSlotId)?.title ?? 'Slot';

  const slotPagesCacheRef = useRef<Partial<Record<SessionId, SlotPagerPageProps['page']>>>({});
  const slotPagesData = useMemo(() => {
    const out = {} as Record<SessionId, SlotPagerPageProps['page']>;
    for (const s of SESSIONS) {
      const slotId = s.id as SessionId;
      const state = slotMenuById[slotId];
      const prev = slotPagesCacheRef.current[slotId];
      const closed = computeSlotClosed(slotId, state, syncedNow);
      const sorted = sortFavoritesAndPurchaseRank(
        filterMenuItems(state.items, {
          query: '',
          customFilter: activeCustomFilter,
          favoritesOnly,
          dietary: dietaryFilter,
          favoriteNames: favoritesSet,
        }),
        favoritesSet,
        slotPurchaseStats,
      );
      const filtered = reuseArray(prev?.filtered, sorted);
      const hasOrderedToday = hasOrderForSlotToday(historyOrders, slotId, syncedNow);
      const foundOrder = findLastOrderForSlot(historyOrders, slotId, syncedNow);
      const lastOrder = foundOrder ? keepIfEqual(prev?.lastOrder ?? undefined, foundOrder) : foundOrder;
      const suggestionVis = keepIfEqual(
        prev?.suggestionVis,
        getSlotSuggestionVisibility(slotId, syncedNow, hasOrderedToday),
      );
      const activeReorder = lastOrder ? reorderItemsByOrderId[lastOrder.order.orderId] ?? EMPTY_REORDER_ITEMS : EMPTY_REORDER_ITEMS;
      const evalRes =
        activeReorder.length === 0
          ? null
          : prev?.reorderEval &&
              prev.activeReorderItems === activeReorder &&
              prev.menuItems === state.items
            ? prev.reorderEval
            : evaluateReorderAvailability(activeReorder, state.items);
      const showReorder =
        suggestionVis.visible &&
        !!lastOrder &&
        lastOrder.relativeLabel !== 'Earlier Today' &&
        !!evalRes &&
        activeReorder.length > 0 &&
        !dismissedReorderOrderIds[lastOrder.order.orderId];

      out[slotId] = keepIfEqual(prev, {
        loaded: state.loaded,
        failed: state.failed,
        menuItems: state.items,
        closed,
        filtered,
        lastOrder,
        suggestionVis,
        activeReorderItems: activeReorder,
        reorderEval: evalRes,
        showReorderSuggestion: showReorder,
      });
    }
    slotPagesCacheRef.current = out;
    return out;
  }, [
    activeCustomFilter,
    computeSlotClosed,
    dietaryFilter,
    dismissedReorderOrderIds,
    favoritesOnly,
    favoritesSet,
    historyOrders,
    reorderItemsByOrderId,
    slotMenuById,
    slotPurchaseStats,
    syncedNow,
  ]);

  const prevSearchModeRef = useRef(isSearchMode);
  useEffect(() => {
    searchFocusProgress.value = withTiming(isSearchMode ? 1 : 0, { duration: 240 });
    prevSearchModeRef.current = isSearchMode;
  }, [isSearchMode, searchFocusProgress]);
  const searchOverlayTopStyle = useAnimatedStyle(() => ({
    // Follows the header only while visible: `top` forces a layout pass on every scroll frame
    top: totalHeaderHeightVal.value - (searchOverlayOpacity.value > 0 ? headerClampVal.value : 0),
  }));

  useEffect(() => {
    if (isSearchMode) {
      headerClampVal.value = reduceMotion
        ? 0
        : withTiming(0, { duration: 160, easing: Easing.out(Easing.cubic) });
    }
    searchOverlayOpacity.value = reduceMotion
      ? isSearchMode
        ? 1
        : 0
      : withTiming(isSearchMode ? 1 : 0, {
          duration: 140,
          easing: Easing.out(Easing.cubic),
        });
  }, [headerClampVal, isSearchMode, reduceMotion, searchOverlayOpacity]);
  const totalHeaderHeight = safeTop + collapsibleHeight + pinnedHeight;
  useEffect(() => {
    if (windowHeight > 0 && windowHeight > viewportHeightVal.value) {
      viewportHeightVal.value = windowHeight;
    }
  }, [viewportHeightVal, windowHeight]);
  const activeFilteredCount = slotPagesData[activeSlotId]?.filtered.length ?? 0;
  useEffect(() => {
    totalHeaderHeightVal.value = totalHeaderHeight;
    pinnedHeaderHeightVal.value = safeTop + pinnedHeight;
    bottomDockReserveVal.value =
      safeBottom +
      (cartTotalItems > 0
        ? 122
        : 68);
    collapsibleHeightVal.value = collapsibleHeight;
  }, [bottomDockReserveVal, cartTotalItems, collapsibleHeight, collapsibleHeightVal, pinnedHeaderHeightVal, pinnedHeight, safeBottom, safeTop, totalHeaderHeight, totalHeaderHeightVal]);
  useEffect(() => {
    const showPrompt = isSearchMode && !hasActiveSearch;
    if (reduceMotion) {
      searchPromptProgress.value = showPrompt ? 1 : 0;
      return;
    }
    searchPromptProgress.value = showPrompt
      ? withSpring(1, { damping: 18, stiffness: 260, mass: 0.78 })
      : withTiming(0, { duration: 150 });
  }, [hasActiveSearch, isSearchMode, reduceMotion, searchPromptProgress]);
  const isShortList =
    listViewportHeight > 0 &&
    listContentHeight > 0 &&
    listContentHeight <= listViewportHeight + 48;
  const canCollapseHeader =
    collapsibleHeight > 0 &&
    !loadingItems &&
    initialLoadDone &&
    !isShortList &&
    activeFilteredCount > 0;

  useEffect(() => {
    canCollapseHeaderVal.value = canCollapseHeader;
    if (!canCollapseHeader) {
      headerClampVal.value = 0;
      lastScrollY.value = 0;
    }
  }, [canCollapseHeader, canCollapseHeaderVal, headerClampVal, lastScrollY]);

  const surfaceBg = colors.bg;
  const blurTint = !isDark ? 'light' : isAmoled ? 'dark' : 'dark';

  return (
    <View style={styles.container}>
      {isOffline && (
        <View style={styles.offlineBanner}>
          <Ionicons name="cloud-offline" size={16} color="#fff" style={{ marginRight: 8 }} />
          <Text style={styles.offlineText}>Offline - Using saved data</Text>
        </View>
      )}

      {/* Fixed status-bar shield so scrolled content never bleeds behind system icons */}
      <View
        style={[
          styles.statusBarShield,
          { height: safeTop, backgroundColor: surfaceBg },
        ]}
        pointerEvents="none"
      />

      {/* Collapsible upper header (greeting, balance, closes-in pill) + pinned slot pills & filter chips */}
      <Reanimated.View
        style={[
          styles.floatingHeaderWrap,
          {
            top: safeTop,
            backgroundColor: surfaceBg,
          },
          floatingHeaderAnimStyle,
        ]}
      >
        <Reanimated.View
          style={collapsibleOpacityAnimStyle}
          onLayout={(ev) => {
            const h = Math.round(ev.nativeEvent.layout.height);
            if (h > 0 && Math.abs(h - collapsibleHeight) > 1) {
              collapsibleHeightVal.value = h;
              setCollapsibleHeight(h);
            }
          }}
        >
          <DemoModeBanner compact />
          {renderCollapsibleHeader()}
        </Reanimated.View>

        <View
          style={{ backgroundColor: surfaceBg }}
          onLayout={(ev) => {
            const h = Math.round(ev.nativeEvent.layout.height);
            if (h > 0 && Math.abs(h - pinnedHeight) > 1) {
              pinnedHeaderHeightVal.value = safeTop + h;
              setPinnedHeight(h);
            }
          }}
        >
          {renderPinnedSlotTabs()}
          <View style={styles.filterBar}>
            <View style={{ flex: 1 }}>
              <MenuFilterBar
                isDark={isDark}
                favoritesOnly={favoritesOnly}
                dietaryFilter={dietaryFilter}
                customFilters={customFilters}
                activeCustomFilterId={activeCustomFilterId}
                onToggleCustomFilter={(chipId) => {
                  setActiveCustomFilterId((prev) => (prev === chipId ? null : chipId));
                  scrollYReanim.value = 0;
                  lastScrollY.value = 0;
                  headerClampVal.value = 0;
                  flatListRefs.current[activeSlotId]?.scrollToOffset({ offset: 0, animated: false });
                }}
                onToggleFavorites={() => {
                  setFavoritesOnly((v) => !v);
                  scrollYReanim.value = 0;
                  lastScrollY.value = 0;
                  headerClampVal.value = 0;
                  flatListRefs.current[activeSlotId]?.scrollToOffset({ offset: 0, animated: false });
                }}
                onCycleDietary={() => {
                  setDietaryFilter((prev) => cycleDietary(prev));
                  scrollYReanim.value = 0;
                  lastScrollY.value = 0;
                  headerClampVal.value = 0;
                  flatListRefs.current[activeSlotId]?.scrollToOffset({ offset: 0, animated: false });
                }}
              />
            </View>
          </View>
        </View>
      </Reanimated.View>

          <View
            style={{ flex: 1 }}
            onLayout={(ev) => {
              const w = Math.round(ev.nativeEvent.layout.width);
              const h = Math.round(ev.nativeEvent.layout.height);
              if (w > 0 && Math.abs(w - measuredPagerWidth) > 0.5) {
                setMeasuredPagerWidth(w);
              }
              if (h > 0 && Math.abs(h - listViewportHeight) > 2) {
                setListViewportHeight(h);
              }
              const targetH = Math.max(windowHeight || 0, h);
              if (targetH > 0 && Math.abs(targetH - viewportHeightVal.value) > 2) {
                viewportHeightVal.value = targetH;
              }
            }}
          >
              <Reanimated.ScrollView
              ref={slotPagerRef}
              horizontal
              pagingEnabled
              directionalLockEnabled
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              bounces={false}
              scrollEventThrottle={16}
              onScroll={onSlotPagerScroll}
              onScrollBeginDrag={() => {
                isUserDraggingSlotPagerRef.current = true;
                isSlotPagerScrollingRef.current = true;
              }}
              onScrollEndDrag={(ev) => {
                if (Math.abs(ev.nativeEvent.velocity?.x ?? 0) < 0.1) {
                  isUserDraggingSlotPagerRef.current = false;
                  isSlotPagerScrollingRef.current = false;
                }
              }}
              onMomentumScrollEnd={() => {
                isUserDraggingSlotPagerRef.current = false;
                isSlotPagerScrollingRef.current = false;
              }}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 0 }}
            >
              {SESSIONS.map((session, idx) => {
                const slotId = session.id as SessionId;
                const activeSlotIdx = Math.max(
                  0,
                  SESSIONS.findIndex((s) => s.id === activeSlotId),
                );
                if (Math.abs(idx - activeSlotIdx) > 1) {
                  return <View key={slotId} style={{ width: pagerWidth, height: '100%' }} />;
                }
                const page = slotPagesData[slotId];
                const isPageLoading = !page.loaded || !initialLoadDone;

                return (
                  <SlotPagerPage
                    key={slotId}
                    slotId={slotId}
                    slotIndex={idx}
                    slotTitle={session.title}
                    pagerWidth={pagerWidth}
                    isActivePage={slotId === activeSlotId}
                    shimmerActive={slotId === activeSlotId && isHomeFocused && isAppActive}
                    isPageLoading={isPageLoading}
                    page={page}
                    reduceMotion={reduceMotion}
                    ferrisDisabled={visualEffects === 'balanced'}
                    isDark={isDark}
                    colors={colors}
                    styles={styles}
                    favoritesSet={favoritesSet}
                    totalHeaderHeight={totalHeaderHeight}
                    pinnedHeight={pinnedHeight}
                    safeTop={safeTop}
                    safeBottom={safeBottom}
                    keyboardHeight={keyboardHeight}
                    hasCartItems={cartTotalItems > 0}
                    windowHeight={windowHeight}
                    listViewportHeight={listViewportHeight}
                    activeSlotIdxVal={activeSlotIdxVal}
                    scrollYReanim={scrollYReanim}
                    lastScrollY={lastScrollY}
                    headerClampVal={headerClampVal}
                    collapsibleHeightVal={collapsibleHeightVal}
                    canCollapseHeaderVal={canCollapseHeaderVal}
                    headerSettleStyle={headerSettleStyle}
                    isRefreshing={refreshing || isResumeSyncing}
                    onRefresh={triggerHomeRefresh}
                    nativeScrollGesture={slotNativeScrollGestures[idx]}
                    pullDistance={pullDistance}
                    registerListRef={registerListRef}
                    onActiveContentSizeChange={handleActiveContentSizeChange}
                    onDismissReorder={handleDismissReorder}
                    onReorderAddToCart={handleReorderAddToCart}
                    onToggleFavorite={handleToggleFavorite}
                    onAddToCart={addToCart}
                    onRemoveFromCart={removeFromCart}
                  />
                );
              })}
            </Reanimated.ScrollView>
          </View>

          <AccentBarRefreshIndicator
            pullDistance={pullDistance}
            refreshing={refreshing || isResumeSyncing}
            topOffset={totalHeaderHeight}
          />

          {/* Dedicated Search Overlay — keeps SlotPagerPage untouched for zero flicker */}
          <Reanimated.View
            style={[
              styles.searchOverlay,
              {
                backgroundColor: colors.bg,
              },
              searchOverlayTopStyle,
              searchOverlayAnimStyle,
            ]}
            pointerEvents={isSearchMode ? 'auto' : 'none'}
          >
            {isSearchMode && !hasActiveSearch ? (
              <Reanimated.View style={[styles.searchPromptContainer, searchPromptAnimStyle]}>
                <Ionicons
                  name="search-outline"
                  size={28}
                  color={isDark ? '#64748B' : '#94A3B8'}
                />
                <Text style={styles.searchPromptTitle}>Search menu items…</Text>
                <Text style={styles.searchPromptSub}>
                  Type a dish or stall name to filter items.
                </Text>
              </Reanimated.View>
            ) : isSearchMode && hasActiveSearch ? (
              <FlatList
                data={searchOverlayItems}
                extraData={searchExtraData}
                keyExtractor={(item, idx) =>
                  String(item.pid || item.meitid || item.ides || item.name || `search_${idx}`)
                }
                removeClippedSubviews={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{
                  paddingTop: 10,
                  paddingBottom: keyboardHeight > 0 ? keyboardHeight + 96 : safeBottom + 108,
                }}
                ListEmptyComponent={
                  <View style={styles.emptyContainer}>
                    <Text style={styles.emptyText}>No matching items found</Text>
                  </View>
                }
                renderItem={renderSearchItem}
              />
            ) : null}
          </Reanimated.View>

          {/* Smooth bottom gradient scrim behind floating search dock & cart bar */}
          {keyboardHeight === 0 && (() => {
            const hasCartBar = cartTotalItems > 0;
            const scrimHeight =
              safeBottom +
              116 +
              (hasCartBar ? 74 : 0);
            const scrimColor = colors.scrimHex;
            return (
              <View
                style={[styles.bottomScrimWrap, { height: scrimHeight }]}
                pointerEvents="none"
              >
                <Svg
                  width="100%"
                  height="100%"
                  viewBox="0 0 1 1"
                  preserveAspectRatio="none"
                >
                  <Defs>
                    <SvgLinearGradient id="bottomScrimGrad" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor={scrimColor} stopOpacity="0" />
                      <Stop offset="0.55" stopColor={scrimColor} stopOpacity="0.82" />
                      <Stop offset="1" stopColor={scrimColor} stopOpacity="1" />
                    </SvgLinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="1" height="1" fill="url(#bottomScrimGrad)" />
                </Svg>
              </View>
            );
          })()}

          {/* B3 Command Dock: [ ☰ ] [ Search menu ] [ ⊞ ] Compact Pass */}
          <Reanimated.View
            style={[
              styles.bottomSearchWrap,
              { bottom: safeBottom + 8 },
              searchDockAnimStyle,
            ]}
            pointerEvents="box-none"
          >
            <View
              style={[
                styles.bottomDockRow,
                isSearchMode ? styles.bottomDockRowExpanded : styles.bottomDockRowCompact,
              ]}
            >
              <Reanimated.View style={[styles.bottomMenuSlot, menuSlotAnimStyle]} pointerEvents={isSearchMode ? 'none' : 'auto'}>
                <ScalePressable
                  style={styles.bottomMenuPill}
                  scaleTo={0.945}
                  haptic="none"
                  onPress={openDrawer}
                  accessibilityLabel="Open menu"
                >
                  <AccentWashGradient
                    id="dockMenuGrad"
                    accentHex={colors.accentFallbackHex}
                    isDark={isDark}
                  />
                  <Ionicons name="menu" size={20} color={colors.text} />
                </ScalePressable>
              </Reanimated.View>

              <Reanimated.View
                style={[
                  styles.bottomSearchOuter,
                  isSearchMode ? styles.bottomSearchOuterExpanded : styles.bottomSearchOuterCompact,
                  searchPressAnimStyle,
                ]}
                onTouchStart={() => {
                  searchPressScale.value = withSpring(0.945, {
                    damping: 18,
                    stiffness: 380,
                    mass: 0.72,
                  });
                }}
                onTouchEnd={() => {
                  searchPressScale.value = withSpring(1, {
                    damping: 18,
                    stiffness: 380,
                    mass: 0.72,
                  });
                }}
                onTouchCancel={() => {
                  searchPressScale.value = withSpring(1, {
                    damping: 18,
                    stiffness: 380,
                    mass: 0.72,
                  });
                }}
              >
                <AccentWashGradient
                  id="dockSearchGrad"
                  accentHex={colors.accentFallbackHex}
                  isDark={isDark}
                />
                <Pressable
                  style={styles.bottomSearchPill}
                  onPress={() => {
                    if (!isSearchOpen) hapticDeep();
                    setIsSearchOpen(true);
                    setIsSearchFocused(true);
                    searchInputRef.current?.focus();
                  }}
                >
                  <Ionicons
                    name="search-outline"
                    size={17}
                    color={colors.textSecondary}
                  />
                  <TextInput
                    ref={searchInputRef}
                    style={styles.bottomSearchInput}
                    placeholder="Search menu"
                    placeholderTextColor={colors.textMuted}
                    value={searchQuery}
                    editable={true}
                    onChangeText={setSearchQuery}
                    onFocus={() => {
                      if (!isSearchOpen) hapticDeep();
                      setIsSearchOpen(true);
                      setIsSearchFocused(true);
                    }}
                    onBlur={() => setIsSearchFocused(false)}
                  />
                  {isSearchMode && (
                    <ScalePressable
                      onPress={closeSearch}
                      haptic="light"
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons
                        name="close-circle"
                        size={17}
                        color={colors.textSecondary}
                      />
                    </ScalePressable>
                  )}
                </Pressable>
              </Reanimated.View>

              <Reanimated.View style={[styles.bottomQrSlot, qrSlotAnimStyle]} pointerEvents={isSearchMode ? 'none' : 'auto'}>
                <ScalePressable
                  style={[
                    styles.bottomQrPassPill,
                    hasActiveQrOrder && styles.bottomQrPassPillReady,
                  ]}
                  scaleTo={0.945}
                  haptic="light"
                  onPress={() => router.push('/history?openLatestQr=1')}
                  accessibilityLabel="Open Latest QR Code"
                >
                  {!hasActiveQrOrder && (
                    <AccentWashGradient
                      id="dockQrGrad"
                      accentHex={colors.accentFallbackHex}
                      isDark={isDark}
                    />
                  )}
                  <Ionicons
                    name="qr-code-outline"
                    size={19}
                    color={hasActiveQrOrder ? '#10B981' : colors.text}
                  />
                  {hasActiveQrOrder && (
                    <Reanimated.View style={[styles.bottomQrLiveDot, styles.bottomQrLiveDotCompact, qrDotAnimStyle]} />
                  )}
                </ScalePressable>
              </Reanimated.View>
            </View>
          </Reanimated.View>

      {cartTotalItems > 0 && keyboardHeight === 0 && (
        <Reanimated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(200).easing(Easing.out(Easing.cubic))}
          exiting={reduceMotion ? undefined : FadeOutDown.duration(150).easing(Easing.in(Easing.cubic))}
          style={[styles.cartBarWrap, { bottom: safeBottom + 66 }, cartBarAnimStyle]}
          pointerEvents={isSearchMode ? 'none' : 'box-none'}
        >
          <ScalePressable
            style={styles.cartBar}
            haptic="medium"
            onPress={() => router.push('/cart')}
            accessibilityLabel={`View Cart, ${cartTotalItems} items, ${formatRupeePrice(cartTotalPrice)}`}
          >
            <View style={styles.cartSummaryLeft}>
              <View style={styles.cartCountBadge}>
                <RollingNumber
                  value={String(cartTotalItems)}
                  lineHeight={16}
                  textStyle={styles.cartCountBadgeText}
                />
              </View>
              <Text style={styles.cartItemsLabel}>
                {cartTotalItems === 1 ? 'item' : 'items'}
              </Text>
              <Text style={styles.cartDotSep}>·</Text>
              <RollingNumber
                value={formatRupeePrice(cartTotalPrice)}
                lineHeight={19}
                textStyle={styles.cartTotalText}
              />
            </View>
            <View style={styles.cartCheckoutBtn}>
              <Text style={styles.cartCheckoutText}>View Cart</Text>
              <Ionicons name="arrow-forward" size={14} color={colors.onAccent} style={{ marginLeft: 4 }} />
            </View>
          </ScalePressable>
        </Reanimated.View>
      )}

      <AnimatedModalShell
        visible={showBalancePref}
        variant="center"
        onRequestClose={() => setShowBalancePref(false)}
        contentStyle={styles.plannerModalContent}
      >
            <View style={styles.plannerHeaderRow}>
              <Text style={styles.plannerModalTitle}>Daily Allowance Planner</Text>
              <ScalePressable
                style={styles.plannerCloseBtn}
                onPress={() => setShowBalancePref(false)}
                hitSlop={8}
                haptic="light"
                accessibilityLabel="Close Daily Allowance Planner"
              >
                <Ionicons name="close" size={17} color={colors.textSecondary} />
              </ScalePressable>
            </View>

            <View style={styles.allowanceSplitHero}>
              <View style={styles.allowanceSplitLeft}>
                <Text style={styles.allowanceSplitLabel}>Daily Budget</Text>
                <View style={styles.allowanceSplitRateRow}>
                  <Text style={styles.allowanceSummaryAmount}>₹{dailyAllowance}</Text>
                  <Text style={styles.allowanceSplitUnit}>/day</Text>
                </View>
              </View>
              <View style={styles.allowanceSplitRight}>
                <Text style={styles.allowanceSplitPool}>
                  {remainingDays} day{remainingDays === 1 ? '' : 's'} · ₹{Math.round(numericBalance).toLocaleString('en-IN')} pool
                </Text>
                <Text style={styles.allowanceSummarySub}>
                  {includeToday ? `${MONTH_NAMES[today.getMonth()].slice(0, 3)} ${currentDay}` : `${MONTH_NAMES[today.getMonth()].slice(0, 3)} ${Math.min(currentDay + 1, daysInMonth)}`}
                  {' → '}
                  {MONTH_NAMES[today.getMonth()].slice(0, 3)} {effectiveEndDay}
                </Text>
              </View>
            </View>

            <View style={styles.calHeaderRow}>
              <Text style={styles.calMonthLabel}>
                {MONTH_NAMES[today.getMonth()]} {today.getFullYear()}
              </Text>
              <ScalePressable
                style={styles.calResetBtn}
                onPress={() => {
                  setAllowanceEndDay(null);
                  void setAllowanceEndDayPref(null);
                }}
              >
                <Text style={styles.calResetText}>Full Month ({daysInMonth})</Text>
              </ScalePressable>
            </View>

            <View style={styles.calWeekRow}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                <Text key={i} style={styles.calWeekLabel}>{d}</Text>
              ))}
            </View>

            <View style={styles.calGrid}>
              {calendarCells.map((day, idx) => {
                if (day === null) {
                  return <View key={`empty_${idx}`} style={styles.calCell} />;
                }
                const col = idx % 7;
                const isPast = day < currentDay;
                const isSelectedStart = day === calendarStartDay;
                const isSelectedEnd = day === effectiveEndDay;
                const isInRange = !isPast && day >= calendarStartDay && day <= effectiveEndDay;
                const isSingleDay = calendarStartDay === effectiveEndDay;
                const roundLeft = isSelectedStart || col === 0;
                const roundRight = isSelectedEnd || col === 6;
                return (
                  <ScalePressable
                    key={`day_${day}`}
                    disabled={isPast}
                    style={[
                      styles.calCell,
                      isPast && { opacity: 0.28 },
                    ]}
                    onPress={() => {
                      setAllowanceEndDay(day);
                      void setAllowanceEndDayPref(day === daysInMonth ? null : day);
                    }}
                  >
                    {isInRange && !isSingleDay && (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.calRibbonBridge,
                          isSelectedStart && { left: 4 },
                          isSelectedEnd && { right: 4 },
                          roundLeft && { borderTopLeftRadius: 999, borderBottomLeftRadius: 999 },
                          roundRight && { borderTopRightRadius: 999, borderBottomRightRadius: 999 },
                        ]}
                      />
                    )}
                    <View
                      style={[
                        styles.calDayCircle,
                        isSelectedEnd && styles.calDayCircleSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.calCellText,
                          isInRange && styles.calCellTextInRange,
                          isSelectedEnd && styles.calCellTextSelected,
                        ]}
                      >
                        {day}
                      </Text>
                    </View>
                  </ScalePressable>
                );
              })}
            </View>

            <ScalePressable
              style={styles.plannerToggleRow}
              haptic="light"
              onPress={() => {
                const next = !includeToday;
                setIncludeTodayPref(next);
                setIncludeToday(next);
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: includeToday }}
            >
              <View>
                <Text style={styles.plannerToggleLabel}>Include Today</Text>
                <Text style={styles.plannerToggleSub}>
                  Count {MONTH_NAMES[today.getMonth()].slice(0, 3)} {currentDay} in remaining days
                </Text>
              </View>
              <CustomSwitch
                value={includeToday}
                onValueChange={(next) => {
                  setIncludeTodayPref(next);
                  setIncludeToday(next);
                }}
                isDark={isDark}
              />
            </ScalePressable>

            <ScalePressable
              style={styles.plannerDoneBtn}
              onPress={() => setShowBalancePref(false)}
            >
              <Text style={styles.plannerDoneBtnText}>Done</Text>
            </ScalePressable>
      </AnimatedModalShell>
      {/* Smooth 1:1 Drag Native Sidebar Drawer (in-view overlay — zero Modal jitter) */}
      <View
        style={styles.drawerRoot}
        pointerEvents={drawerOpen ? 'auto' : 'none'}
        {...drawerPanResponder.panHandlers}
      >
        <Reanimated.View style={[styles.drawerBackdrop, drawerBackdropStyle]}>
          <Pressable style={{ flex: 1 }} onPress={() => closeDrawer()} />
        </Reanimated.View>

        <Reanimated.View
          renderToHardwareTextureAndroid
          style={[
            styles.drawerPanel,
            {
              paddingTop: Math.max(insets.top, 24) + 18,
              paddingBottom: Math.max(insets.bottom, 16) + 12,
            },
            drawerPanelStyle,
          ]}
        >
          <GestureDetector gesture={accountCardSwipeGesture}>
            <Pressable
              style={({ pressed }) => [
                styles.drawerAccountCard,
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => {
                hapticTap();
                closeDrawer(() => setAccountSheetVisible(true));
              }}
              accessibilityRole="button"
              accessibilityLabel={`Switch account, currently ${displayName}`}
            >
              <View style={styles.drawerAccountCardTop}>
                <View style={styles.drawerAvatar}>
                  <Text style={styles.drawerAvatarText}>
                    {displayName.charAt(0).toUpperCase()}
                  </Text>
                </View>

                <View style={styles.drawerAccountInfo}>
                  <Text style={styles.drawerName} numberOfLines={1}>
                    {displayName}
                  </Text>
                  {getSession().regNo ? (
                    <Text style={styles.drawerSub} numberOfLines={1}>
                      {getSession().regNo}
                    </Text>
                  ) : null}
                  <Text style={styles.drawerBalancePill} numberOfLines={1}>
                    {privacyBalance ? '₹•••• • ₹•••/day' : `${balance ?? '₹0.00'} • ₹${Math.round(Number.parseFloat(dailyAllowance) || 0)}/day`}
                  </Text>
                </View>

                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={colors.textMuted}
                  style={{ marginLeft: 4 }}
                />
              </View>

              {savedAccounts.length > 1 ? (
                <View style={styles.drawerPaginationRow}>
                  {savedAccounts.map((acct) => {
                    const key = (acct.regNo || acct.internalId).trim();
                    const isActive = key === activeAccountKey;
                    return (
                      <View
                        key={key}
                        style={[
                          styles.drawerPageDot,
                          isActive && styles.drawerPageDotActive,
                        ]}
                      />
                    );
                  })}
                </View>
              ) : null}
            </Pressable>
          </GestureDetector>

          <View style={styles.drawerMenu}>
            <Pressable
              style={({ pressed }) => [
                styles.drawerItem,
                styles.drawerItemActive,
                pressed && { opacity: 0.75 },
              ]}
              onPress={() => closeDrawer()}
            >
              <View style={[styles.drawerIconBadge, styles.drawerIconBadgeActive]}>
                <Ionicons name="restaurant" size={18} color={colors.accent} />
              </View>
              <Text style={[styles.drawerItemText, styles.drawerItemTextActive]}>
                Menu & Home
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.drawerItem, pressed && { opacity: 0.65 }]}
              onPress={() => {
                hapticTap();
                navigateFromDrawer('/history');
              }}
            >
              <View style={styles.drawerIconBadge}>
                <Ionicons name="receipt-outline" size={18} color={colors.textSecondary} />
              </View>
              <Text style={[styles.drawerItemText, { flex: 1 }]}>Orders & QR Codes</Text>
              {hasActiveQrOrder && (
                <View style={styles.drawerActiveBadge}>
                  <Reanimated.View style={[styles.bottomQrLiveDot, qrDotAnimStyle]} />
                  <Text style={styles.drawerActiveBadgeText}>{activeOrdersCount}</Text>
                </View>
              )}
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.drawerItem, pressed && { opacity: 0.65 }]}
              onPress={() => {
                hapticTap();
                navigateFromDrawer('/insights');
              }}
            >
              <View style={styles.drawerIconBadge}>
                <Ionicons name="analytics-outline" size={18} color={colors.textSecondary} />
              </View>
              <Text style={styles.drawerItemText}>Spend Insights</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.drawerItem, pressed && { opacity: 0.65 }]}
              onPress={() => {
                hapticTap();
                closeDrawer(() => setShowBalancePref(true));
              }}
            >
              <View style={styles.drawerIconBadge}>
                <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
              </View>
              <Text style={styles.drawerItemText}>Daily Allowance Planner</Text>
            </Pressable>
          </View>

          <View style={styles.drawerFooter}>
            <View style={styles.drawerUtilityRow}>
              <Pressable
                style={({ pressed }) => [styles.drawerUtilityPill, pressed && { opacity: 0.65 }]}
                onPress={() => {
                  hapticTap();
                  navigateFromDrawer('/settings');
                }}
              >
                <Ionicons name="settings-outline" size={16} color={colors.textSecondary} />
                <Text style={styles.drawerUtilityText}>Settings</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [styles.drawerUtilityPill, pressed && { opacity: 0.65 }]}
                onPress={() => {
                  hapticTap();
                  closeDrawer(() => void onRefresh());
                }}
              >
                <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />
                <Text style={styles.drawerUtilityText}>Refresh</Text>
              </Pressable>
            </View>

            <Pressable
              style={({ pressed }) => [styles.drawerSignOutBtn, pressed && { opacity: 0.65 }]}
              onPress={() => closeDrawer(() => void handleSignOut())}
            >
              <Ionicons name="log-out-outline" size={20} color="#EF4444" />
              <Text style={styles.drawerSignOutText}>Sign Out</Text>
            </Pressable>
            <Text style={styles.drawerVersionText}>{APP_VERSION_LABEL}</Text>
          </View>
        </Reanimated.View>
      </View>

      <AccountSwitcherSheet
        visible={accountSheetVisible}
        onClose={() => setAccountSheetVisible(false)}
        privacyMode={privacyBalance}
        onSwitched={(acct) => {
          refreshSavedAccounts();
          const label = formatDisplayName(acct.name, '') || acct.regNo || 'account';
          showAccountToast(`Switched to ${label}`);
        }}
      />

      <UpdatePromptModal
        visible={updateModalVisible}
        updateResult={autoUpdateResult}
        onClose={() => setUpdateModalVisible(false)}
      />

      <ReportIssueModal
        visible={crashModalVisible}
        mode="crash"
        crashSummary={pendingCrash?.summary ?? null}
        onClose={handleCloseCrashModal}
        onSubmitted={() => {
          void clearPendingCrash();
        }}
      />

      {accountToastText ? (
        <Reanimated.View
          entering={FadeInDown.duration(180)}
          exiting={FadeOutDown.duration(180)}
          pointerEvents="none"
          style={[
            styles.accountToastWrap,
            { bottom: Math.max(insets.bottom, 16) + 74 },
          ]}
        >
          <View style={styles.accountToastPill}>
            <Ionicons name="checkmark-circle" size={15} color="#10B981" />
            <Text style={styles.accountToastText}>{accountToastText}</Text>
          </View>
        </Reanimated.View>
      ) : null}
    </View>
  );
}

const createStyles = (
  isDark: boolean,
  colors: AppThemeColors,
  isAmoled: boolean,
  isBalancedVisualEffects = false,
) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  statusBarShield: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 12,
  },
  floatingHeaderWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 10,
  },
  headerContainer: {
    paddingTop: 8,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  pinnedTabsWrap: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    backgroundColor: colors.bg,
  },
  greeting: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  username: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.3,
  },
  balanceValue: {
    fontSize: 16.5,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.2,
  },
  dailyAllowanceText: {
    fontSize: 11,
    marginTop: 2,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  dailyAllowanceSubText: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 1,
    color: colors.textMuted,
  },
  tabsContainer: {
    flexDirection: 'row',
    position: 'relative',
    backgroundColor: colors.surface,
    borderRadius: 999,
    padding: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  slidingTabPill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 999,
    backgroundColor: colors.accent,
  },
  tab: {
    flex: 1,
    paddingVertical: 8.5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    zIndex: 1,
  },
  activeTab: {
    backgroundColor: 'transparent',
  },
  tabText: {
    color: colors.textSecondary,
    fontWeight: '600',
    fontSize: 13.5,
  },
  activeTabText: {
    color: colors.onAccent,
    fontWeight: '700',
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  searchInput: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
  },
  footerContainer: {
    paddingTop: 20,
    paddingBottom: 40,
    alignItems: 'center',
    width: '100%',
  },
  footerDivider: {
    width: '80%',
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.divider,
    marginBottom: 20,
  },
  linksContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 10,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.elevated,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  linkText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 6,
  },
  listContent: {
    paddingBottom: 112,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    marginHorizontal: 16,
    marginBottom: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
  },
  imageWrap: {
    width: 74,
    height: 74,
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 17, 19, 0.08)',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imageFallback: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(17, 17, 19, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: {
    flex: 1,
    marginLeft: 12,
    marginRight: 10,
    justifyContent: 'center',
  },
  itemName: {
    fontSize: 15.5,
    fontWeight: '600',
    color: colors.text,
    lineHeight: 20,
  },
  itemSubName: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  itemStall: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 3,
    fontWeight: '500',
  },
  itemPrice: {
    fontSize: 16.5,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'right',
    letterSpacing: -0.2,
  },
  itemStock: {
    fontSize: 11,
    color: '#22C55E',
    marginTop: 4,
    fontWeight: '600',
  },
  stockFooterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  stockFooterDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stockFooterText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  sectionDividerWrap: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 12,
  },
  sectionDividerLine: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.divider,
    marginBottom: 10,
  },
  sectionDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.elevated,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  sectionDividerLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  sectionDividerAction: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  actionContainer: {
    minWidth: 82,
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 8,
  },
  addButton: {
    backgroundColor: colors.accentSoft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accentBorder,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 18,
  },
  addText: {
    color: colors.accent,
    fontWeight: '700',
    fontSize: 12.5,
  },
  qtyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: 8,
  },
  qtyBtn: {
    paddingVertical: 5,
    paddingHorizontal: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyText: {
    color: colors.onAccent,
    fontSize: 16,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  qtyValue: {
    color: colors.onAccent,
    fontSize: 13.5,
    fontWeight: '700',
    marginHorizontal: 3,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    color: colors.textSecondary,
    textAlign: 'center',
    fontSize: 15,
  },
  cartBarWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 16,
  },
  cartBar: {
    width: '86%',
    maxWidth: 344,
    height: 52,
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingLeft: 12,
    paddingRight: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: isBalancedVisualEffects ? 2 : 9,
  },
  cartSummaryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    marginRight: 8,
  },
  cartCountBadge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  cartCountBadgeText: {
    color: colors.onAccent,
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  cartItemsLabel: {
    color: colors.onAccent,
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.92,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  cartDotSep: {
    color: colors.onAccent,
    fontSize: 13,
    fontWeight: '700',
    opacity: 0.68,
    marginHorizontal: 6,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  cartTotalText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  cartSummaryText: {
    color: colors.onAccent,
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cartCheckoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  cartCheckoutText: {
    color: colors.onAccent,
    fontSize: 13,
    fontWeight: '800',
  },
  outOfStockText: {
    color: '#EF4444',
    fontSize: 11.5,
    fontWeight: '700',
    textAlign: 'right',
  },
  soldOutToggleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    marginBottom: 14,
    paddingHorizontal: 16,
  },
  soldOutToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  soldOutToggleText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  signOutBtn: {
    backgroundColor: '#EF4444',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  signOutBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  offlineBanner: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#EF4444',
    padding: 10,
    paddingBottom: Platform.OS === 'ios' ? 30 : 10,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    zIndex: 100,
  },
  offlineText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14,
  },
  offlineStateContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  offlineStateText: {
    fontSize: 16,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContent: {
    backgroundColor: colors.surface,
    padding: 24,
    borderRadius: 18,
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
    marginBottom: 10,
    textAlign: 'center',
  },
  modalDesc: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 14,
  },
  modalWarning: {
    fontSize: 14,
    color: '#EF4444',
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEE2E2',
    padding: 12,
    borderRadius: 8,
    textAlign: 'center',
  },
  modalBtn: {
    backgroundColor: colors.accent,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalBtnText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '700',
  },
  plannerModalContent: {
    backgroundColor: isDark ? '#121214' : colors.surface,
    padding: 20,
    borderRadius: 24,
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : colors.border,
  },
  plannerHeaderRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  plannerModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.2,
  },
  plannerCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allowanceSplitHero: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.elevated,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : colors.border,
  },
  allowanceSplitLeft: {
    flex: 1,
    paddingRight: 10,
  },
  allowanceSplitLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 2,
  },
  allowanceSplitRateRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  allowanceSummaryAmount: {
    fontSize: 23,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  allowanceSplitUnit: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    marginLeft: 2,
  },
  allowanceSplitRight: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: isDark ? 'rgba(255, 255, 255, 0.12)' : colors.border,
    paddingLeft: 12,
    alignItems: 'flex-end',
  },
  allowanceSplitPool: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  allowanceSummarySub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  calHeaderRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  calMonthLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  calResetBtn: {
    backgroundColor: colors.elevated,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  calResetText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text,
  },
  calWeekRow: {
    width: '100%',
    flexDirection: 'row',
    marginBottom: 4,
  },
  calWeekLabel: {
    width: `${100 / 7}%` as any,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
  },
  calGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calCell: {
    width: `${100 / 7}%` as any,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginVertical: 1,
  },
  calRibbonBridge: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    left: 0,
    right: 0,
    backgroundColor: colors.accentSoft,
  },
  calDayCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  calDayCircleSelected: {
    backgroundColor: colors.accent,
  },
  calCellText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  calCellTextInRange: {
    color: colors.text,
    fontWeight: '700',
  },
  calCellTextSelected: {
    color: colors.onAccent,
    fontWeight: '800',
  },
  plannerToggleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.elevated,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginTop: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : colors.border,
  },
  plannerToggleLabel: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  plannerToggleSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
  },
  plannerDoneBtn: {
    width: '100%',
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 13,
    backgroundColor: isDark ? '#FFFFFF' : '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plannerDoneBtnText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: isDark ? '#000000' : '#FFFFFF',
  },
  menuIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  menuActiveDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#22C55E',
  },
  drawerPanel: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: DRAWER_WIDTH,
    backgroundColor: isAmoled ? colors.bg : colors.surface,
    paddingTop: 48,
    paddingBottom: 24,
    paddingHorizontal: 18,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
    justifyContent: 'space-between',
    elevation: isBalancedVisualEffects ? 3 : 24,
  },
  drawerAccountCard: {
    backgroundColor: isAmoled ? colors.surface : colors.elevated,
    borderRadius: 18,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
  },
  drawerAccountCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  drawerAccountInfo: {
    flex: 1,
    minWidth: 0,
  },
  drawerPaginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 10,
  },
  drawerPageDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.textMuted,
    opacity: 0.45,
  },
  drawerPageDotActive: {
    width: 14,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.accent,
    opacity: 1,
  },
  drawerHeader: {
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  drawerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  drawerAvatarText: {
    color: colors.accent,
    fontSize: 18,
    fontWeight: '800',
  },
  drawerName: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.text,
  },
  drawerSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  drawerBalancePill: {
    alignSelf: 'flex-start',
    marginTop: 6,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: isAmoled ? colors.elevated : colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    overflow: 'hidden',
    fontVariant: ['tabular-nums'],
  },
  drawerMenu: {
    flex: 1,
    paddingTop: 16,
    gap: 6,
  },
  drawerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  drawerItemActive: {
    backgroundColor: colors.accentSoft,
  },
  drawerIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  drawerIconBadgeActive: {
    backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.85)',
  },
  drawerItemText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.text,
  },
  drawerItemTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  drawerUtilityRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  drawerUtilityPill: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  drawerUtilityText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  drawerLiveBadge: {
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  drawerLiveBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#22C55E',
  },
  drawerDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.divider,
    marginVertical: 12,
  },
  drawerFooter: {
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  drawerSignOutBtn: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
  },
  accountToastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 250,
  },
  accountToastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: isDark ? 0.45 : 0.12,
    shadowRadius: 12,
    elevation: isBalancedVisualEffects ? 2 : 10,
  },
  accountToastText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  drawerSignOutText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#EF4444',
  },
  drawerVersionText: {
    marginTop: 12,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
    letterSpacing: 0.2,
  },
  drawerRoot: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 200,
    elevation: isBalancedVisualEffects ? 3 : 24,
  },
  drawerBackdrop: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#000000',
  },
  editNickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.elevated,
  },
  editNickText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.accent,
  },
  nicknameInput: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.elevated,
    paddingHorizontal: 12,
    fontSize: 15,
    color: colors.text,
  },
  skeletonCard: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 12,
    marginHorizontal: 16,
    marginBottom: 10,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  skeletonImg: {
    width: 74,
    height: 74,
    borderRadius: 12,
    backgroundColor: colors.elevated,
  },
  skeletonLine: {
    height: 14,
    borderRadius: 6,
    backgroundColor: colors.elevated,
  },
  skeletonBtn: {
    width: 68,
    height: 32,
    borderRadius: 8,
    backgroundColor: colors.elevated,
  },
  reorderCard: {
    marginHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    overflow: 'hidden',
    gap: 10,
  },
  reorderCloseBtnRight: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderCenterCol: {
    flex: 1,
    alignItems: 'flex-start',
  },
  reorderActionsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reorderHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    flexWrap: 'wrap',
  },
  reorderAutoBadge: {
    backgroundColor: colors.accentSoft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accentBorder,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  reorderAutoBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 0.2,
  },
  reorderSubHint: {
    fontSize: 10.5,
    fontWeight: '500',
    color: colors.textSecondary,
    marginTop: 2,
    textAlign: 'left',
  },
  reorderLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.55,
    textAlign: 'left',
  },
  reorderSummary: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    marginTop: 4,
    textAlign: 'left',
  },
  reorderActionsTop: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  reorderIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  reorderIconBtnSecondary: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderPrimaryBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  reorderPrimaryBtnText: {
    color: colors.onAccent,
    fontSize: 12,
    fontWeight: '700',
  },
  reorderSecondaryBtn: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  reorderSecondaryBtnText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  quickQrBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickQrDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  countdownRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    marginTop: 6,
  },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  countdownPillOpen: {
    backgroundColor: isDark ? 'rgba(34, 197, 94, 0.14)' : '#DCFCE7',
  },
  countdownPillUrgent: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEE2E2',
  },
  countdownPillUpcoming: {
    backgroundColor: colors.elevated,
  },
  countdownPillClosed: {
    backgroundColor: colors.elevated,
  },
  countdownText: {
    fontSize: 11,
    fontWeight: '600',
  },
  countdownTextOpen: {
    color: isDark ? '#4ADE80' : '#15803D',
  },
  countdownTextUrgent: {
    color: isDark ? '#F87171' : '#B91C1C',
  },
  countdownTextUpcoming: {
    color: colors.textSecondary,
  },
  countdownTextClosed: {
    color: colors.textMuted,
  },
  filterChipsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingTop: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  filterChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: colors.onAccent,
  },
  sessionClosedHero: {
    minHeight: 280,
    marginTop: 24,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
  },
  sessionClosedHeroInner: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingTop: 12,
    paddingBottom: 4,
  },
  sessionClosedIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  sessionClosedTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  sessionClosedSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 20,
  },
  pacePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    marginTop: 8,
  },
  pacePillOver: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEE2E2',
  },
  pacePillOk: {
    backgroundColor: isDark ? 'rgba(34, 197, 94, 0.14)' : '#DCFCE7',
  },
  pacePillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pacePillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  pacePillTextOver: {
    color: isDark ? '#F87171' : '#B91C1C',
  },
  pacePillTextOk: {
    color: isDark ? '#4ADE80' : '#15803D',
  },
  headerStatusInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  searchOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 14,
  },
  searchPromptContainer: {
    paddingTop: 48,
    paddingHorizontal: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  searchPromptTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    marginTop: 4,
  },
  searchPromptSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  bottomScrimWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
  },
  statusPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  armedTimerPillText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.accent,
  },
  undoToastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 50,
  },
  undoToastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: isDark ? '#18181B' : '#111827',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  undoToastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  undoToastBtnText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
  },
  sheetPresetsWrap: {
    gap: 6,
  },
  sheetPresetsEyebrow: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: colors.textMuted,
  },
  sheetPresetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.elevated,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 7,
    gap: 4,
  },
  sheetPresetChipMain: {
    maxWidth: 150,
  },
  sheetPresetChipName: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
  },
  sheetPresetChipMeta: {
    fontSize: 10.5,
    color: colors.textMuted,
  },
  sheetPresetChipRemove: {
    padding: 3,
  },
  allowanceWarnBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: 'rgba(245, 158, 11, 0.34)',
  },
  allowanceWarnText: {
    color: '#FBBF24',
  },
  confirmCtaSubtext: {
    fontSize: 11.5,
    color: colors.textMuted,
    textAlign: 'center',
  },
  customDishRowWrap: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
  },
  customDishTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.accentBorder,
    backgroundColor: colors.accentSoft,
  },
  customDishInput: {
    backgroundColor: colors.elevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: colors.text,
  },
  confirmSheetCard: {
    backgroundColor: isDark ? '#0A0A0C' : colors.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: isDark ? 'rgba(255, 255, 255, 0.14)' : colors.border,
    gap: 12,
  },
  confirmSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  confirmSheetTitle: {
    fontSize: 18,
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
    gap: 8,
  },
  confirmItemName: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.text,
    includeFontPadding: false,
  },
  confirmItemSub: {
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.textSecondary,
    marginTop: 2,
    includeFontPadding: false,
  },
  confirmWalletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    marginTop: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  confirmWalletLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  confirmAllowanceSub: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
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
    fontVariant: ['tabular-nums'],
  },
  deltaArrow: {
    fontSize: 13,
    color: colors.textMuted,
  },
  deltaNew: {
    fontSize: 14,
    fontWeight: '800',
    color: '#10B981',
    fontVariant: ['tabular-nums'],
  },
  deltaDanger: {
    color: '#EF4444',
  },
  shortfallWarnBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  shortfallWarnText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '700',
    color: isDark ? '#FCA5A5' : '#B91C1C',
  },
  quickScheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.elevated,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  quickScheduleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  quickSchedChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  quickSchedChipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
  },
  quickSchedChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  quickSchedChipTextActive: {
    color: colors.accent,
  },
  confirmSheetActions: {
    gap: 8,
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
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 28,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  sheetSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    marginTop: 3,
  },
  sheetCountdownBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  sheetCountdownLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.accent,
  },
  sheetCountdownValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  sheetItemsBox: {
    marginTop: 12,
    marginBottom: 14,
    backgroundColor: colors.elevated,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 13,
    paddingVertical: 6,
  },
  sheetItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  sheetItemName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
  },
  sheetItemRight: {
    flexShrink: 0,
  },
  sheetTotalLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  sheetTotalVal: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  sheetBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sheetBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBtnPrimary: {
    backgroundColor: colors.accent,
  },
  sheetBtnSecondary: {
    backgroundColor: colors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sheetBtnDanger: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(248, 113, 113, 0.36)' : '#FECACA',
  },
  sheetBtnPrimaryText: {
    color: colors.onAccent,
    fontSize: 13.5,
    fontWeight: '800',
  },
  sheetBtnSecondaryText: {
    color: colors.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  sheetBtnDangerText: {
    color: '#EF4444',
    fontSize: 13.5,
    fontWeight: '800',
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 10,
    gap: 8,
    backgroundColor: colors.bg,
  },
  bottomSearchWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 15,
    paddingHorizontal: 16,
  },
  bottomDockRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  bottomDockRowCompact: {
    justifyContent: 'center',
    gap: 0,
  },
  bottomDockRowExpanded: {
    justifyContent: 'center',
    gap: 0,
  },
  bottomSearchOuter: {
    height: 48,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: isDark ? 'rgba(24, 24, 28, 0.90)' : colors.elevated,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    justifyContent: 'center',
  },
  bottomSearchOuterCompact: {
    flex: 1,
  },
  bottomSearchOuterExpanded: {
    flex: 1,
    width: '100%',
  },
  bottomSearchBlur: {
    width: '100%',
    borderRadius: 999,
    overflow: 'hidden',
  },
  bottomBlurTintOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: isDark ? 'rgba(18, 18, 22, 0.62)' : 'rgba(255, 255, 255, 0.68)',
  },
  bottomSearchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'transparent',
    paddingHorizontal: 16,
    height: '100%',
  },
  bottomMenuSlot: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomMenuPill: {
    width: '100%',
    height: 48,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: isDark ? 'rgba(24, 24, 28, 0.90)' : colors.elevated,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomQrSlot: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bottomQrPassPill: {
    width: '100%',
    height: 48,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: isDark ? 'rgba(24, 24, 28, 0.90)' : colors.elevated,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 0,
  },
  bottomQrPassPillReady: {
    backgroundColor: '#10B98122',
    borderColor: '#10B98155',
    borderTopColor: '#10B98166',
  },
  bottomQrPassText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  bottomQrPassTextReady: {
    color: '#10B981',
  },
  bottomQrLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  bottomQrLiveDotCompact: {
    position: 'absolute',
    top: 9,
    right: 9,
  },
  drawerActiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#10B98122',
    borderWidth: 1,
    borderColor: '#10B98144',
  },
  drawerActiveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#10B981',
  },
  topRail: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  headerGridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginBottom: 2,
  },
  headerLeftCol: {
    flex: 1,
    justifyContent: 'center',
  },
  heroGreetingBlock: {
    marginTop: 0,
    alignItems: 'flex-start',
  },
  headerCountdownPill: {
    height: 24,
    paddingVertical: 0,
    marginTop: 0,
    marginBottom: 0,
    justifyContent: 'center',
    alignSelf: 'center',
  },
  headerCountdownDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  headerCountdownText: {
    fontVariant: ['tabular-nums'],
  },
  topRailLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandWordmark: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.4,
  },
  walletCardV1: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    minWidth: 146,
    marginTop: 2,
  },
  walletCardTop: {
    paddingHorizontal: 11,
    paddingTop: 8,
    paddingBottom: 6,
    alignItems: 'flex-end',
  },
  walletFooterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  walletFooterText: {
    fontSize: 10,
    fontWeight: '700',
  },
  heroRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  bottomSearchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
    paddingVertical: 0,
  },
});
