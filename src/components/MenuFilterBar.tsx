import React, { useCallback, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import type { DietaryFilter } from '../utils/menuFilter';
import type { CustomFilterChip } from '../utils/customFilters';
import { useAppTheme } from '../utils/ThemeContext';
import { useReduceMotion } from '../utils/motionPrefs';
import { ScalePressable } from './ScalePressable';

export function cycleDietary(current: DietaryFilter): DietaryFilter {
  if (current === 'all') return 'veg';
  if (current === 'veg') return 'non-veg';
  return 'all';
}

export interface MenuFilterBarProps {
  isDark: boolean;
  favoritesOnly: boolean;
  inStockOnly?: boolean;
  dietaryFilter: DietaryFilter;
  customFilters?: readonly CustomFilterChip[];
  activeCustomFilterId?: string | null;
  onToggleCustomFilter?: (chipId: string) => void;
  onToggleFavorites: () => void;
  onToggleInStock?: () => void;
  onCycleDietary: () => void;
  compact?: boolean;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  leftScroll: {
    flex: 1,
    minWidth: 0,
  },
  leftScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 1,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipCompact: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 4,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextCompact: {
    fontSize: 11.5,
  },
  dietaryPill: {
    flexShrink: 0,
    justifyContent: 'center',
  },
  dietaryLabelStage: {
    position: 'relative',
    width: '100%',
    height: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dietaryLabelLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dietaryMeasureWrap: {
    position: 'absolute',
    opacity: 0,
    left: 0,
    top: 0,
    flexDirection: 'row',
  },
  dietaryMeasureClone: {
    alignSelf: 'flex-start',
  },
});

export const MenuFilterBar = React.memo(function MenuFilterBar({
  isDark,
  favoritesOnly,
  inStockOnly = false,
  dietaryFilter,
  customFilters,
  activeCustomFilterId = null,
  onToggleCustomFilter,
  onToggleFavorites,
  onToggleInStock,
  onCycleDietary,
  compact = false,
}: MenuFilterBarProps) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const dietaryWidth = useSharedValue(0);
  const dietaryColorProgress = useSharedValue(
    dietaryFilter === 'veg' ? 1 : dietaryFilter === 'non-veg' ? 2 : 0,
  );
  const allLabelOpacity = useSharedValue(dietaryFilter === 'all' ? 1 : 0);
  const vegLabelOpacity = useSharedValue(dietaryFilter === 'veg' ? 1 : 0);
  const nonVegLabelOpacity = useSharedValue(dietaryFilter === 'non-veg' ? 1 : 0);
  const cachedDietaryWidthsRef = useRef<Partial<Record<DietaryFilter, number>>>({});

  const animateToDietaryState = useCallback(
    (targetKey: DietaryFilter) => {
      const targetColor = targetKey === 'veg' ? 1 : targetKey === 'non-veg' ? 2 : 0;
      const targetW = cachedDietaryWidthsRef.current[targetKey];
      if (reduceMotion) {
        dietaryColorProgress.value = targetColor;
        allLabelOpacity.value = targetKey === 'all' ? 1 : 0;
        vegLabelOpacity.value = targetKey === 'veg' ? 1 : 0;
        nonVegLabelOpacity.value = targetKey === 'non-veg' ? 1 : 0;
        if (targetW && targetW > 0) dietaryWidth.value = targetW;
        return;
      }
      dietaryColorProgress.value = withTiming(targetColor, {
        duration: 220,
        easing: Easing.out(Easing.cubic),
      });

      const fadeOut = () => withTiming(0, { duration: 70, easing: Easing.out(Easing.cubic) });
      const fadeIn = () =>
        withDelay(50, withTiming(1, { duration: 140, easing: Easing.out(Easing.cubic) }));

      allLabelOpacity.value = targetKey === 'all' ? fadeIn() : fadeOut();
      vegLabelOpacity.value = targetKey === 'veg' ? fadeIn() : fadeOut();
      nonVegLabelOpacity.value = targetKey === 'non-veg' ? fadeIn() : fadeOut();

      if (targetW && targetW > 0) {
        if (dietaryWidth.value === 0) {
          dietaryWidth.value = targetW;
        } else if (Math.abs(dietaryWidth.value - targetW) > 0.5) {
          dietaryWidth.value = withTiming(targetW, {
            duration: 220,
            easing: Easing.out(Easing.cubic),
          });
        }
      }
    },
    [
      allLabelOpacity,
      dietaryColorProgress,
      dietaryWidth,
      nonVegLabelOpacity,
      reduceMotion,
      vegLabelOpacity,
    ],
  );

  const handleMeasureVariant = useCallback(
    (variant: DietaryFilter) => (ev: LayoutChangeEvent) => {
      const nextW = Math.ceil(ev.nativeEvent.layout.width) + 3;
      if (nextW <= 3) return;
      const prevW = cachedDietaryWidthsRef.current[variant];
      cachedDietaryWidthsRef.current[variant] = nextW;
      if (variant === dietaryFilter && (!prevW || dietaryWidth.value === 0)) {
        dietaryWidth.value = nextW;
      }
    },
    [dietaryFilter, dietaryWidth],
  );

  useEffect(() => {
    animateToDietaryState(dietaryFilter);
  }, [animateToDietaryState, dietaryFilter]);

  const handleDietaryPress = useCallback(() => {
    const nextFilter = cycleDietary(dietaryFilter);
    animateToDietaryState(nextFilter);
    onCycleDietary();
  }, [animateToDietaryState, dietaryFilter, onCycleDietary]);

  const vegBg = isDark ? 'rgba(22, 163, 74, 0.24)' : '#DCFCE7';
  const vegBorder = isDark ? 'rgba(74, 222, 128, 0.65)' : '#16A34A';
  const nonVegBg = isDark ? 'rgba(220, 38, 38, 0.24)' : '#FEE2E2';
  const nonVegBorder = isDark ? 'rgba(248, 113, 113, 0.68)' : '#DC2626';

  const dietaryPillAnimStyle = useAnimatedStyle(() => {
    const bg = interpolateColor(
      dietaryColorProgress.value,
      [0, 1, 2],
      [colors.elevated, vegBg, nonVegBg],
    );
    const border = interpolateColor(
      dietaryColorProgress.value,
      [0, 1, 2],
      [colors.border, vegBorder, nonVegBorder],
    );
    return {
      backgroundColor: bg,
      borderColor: border,
      ...(dietaryWidth.value > 0
        ? { width: dietaryWidth.value, overflow: 'hidden' as const }
        : {}),
    };
  });

  const allLabelAnimStyle = useAnimatedStyle(() => ({ opacity: allLabelOpacity.value }));
  const vegLabelAnimStyle = useAnimatedStyle(() => ({ opacity: vegLabelOpacity.value }));
  const nonVegLabelAnimStyle = useAnimatedStyle(() => ({ opacity: nonVegLabelOpacity.value }));

  const baseChipStyle = [
    styles.chip,
    compact && styles.chipCompact,
    {
      backgroundColor: colors.elevated,
      borderColor: colors.border,
    },
  ];
  const activeChipStyle = {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  };
  const baseTextStyle = [
    styles.chipText,
    compact && styles.chipTextCompact,
    { color: colors.textSecondary },
  ];
  const activeTextStyle = {
    color: colors.onAccent,
    fontWeight: '700' as const,
  };

  const enabledChips = (customFilters ?? []).filter((chip) => chip.enabled);

  return (
    <View style={styles.row}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.leftScroll}
        contentContainerStyle={styles.leftScrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <ScalePressable
          style={[baseChipStyle, favoritesOnly && activeChipStyle]}
          onPress={onToggleFavorites}
          accessibilityLabel="Toggle favorites filter"
          haptic="light"
        >
          <Ionicons
            name={favoritesOnly ? 'star' : 'star-outline'}
            size={compact ? 12 : 13}
            color={favoritesOnly ? colors.onAccent : colors.textSecondary}
          />
          <Text style={[baseTextStyle, favoritesOnly && activeTextStyle]}>Fav</Text>
        </ScalePressable>

        {onToggleInStock && (
          <ScalePressable
            style={[baseChipStyle, inStockOnly && activeChipStyle]}
            onPress={onToggleInStock}
            accessibilityLabel="Toggle in stock filter"
            haptic="light"
          >
            <Text style={[baseTextStyle, inStockOnly && activeTextStyle]}>In Stock</Text>
          </ScalePressable>
        )}

        {onToggleCustomFilter &&
          enabledChips.map((chip) => {
            const isSelected = activeCustomFilterId === chip.id;
            return (
              <ScalePressable
                key={chip.id}
                style={[baseChipStyle, isSelected && activeChipStyle]}
                onPress={() => onToggleCustomFilter(chip.id)}
                accessibilityLabel={`Toggle ${chip.label} filter`}
                haptic="light"
              >
                <Text style={[baseTextStyle, isSelected && activeTextStyle]}>
                  {chip.label}
                </Text>
              </ScalePressable>
            );
          })}
      </ScrollView>

      {/* Permanently mounted invisible measurers for all 3 dietary labels (+3px buffer) */}
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        style={styles.dietaryMeasureWrap}
      >
        <View
          onLayout={handleMeasureVariant('all')}
          style={[baseChipStyle, styles.dietaryPill, styles.dietaryMeasureClone]}
        >
          <Text style={[baseTextStyle]} numberOfLines={1}>
            Veg / Non-Veg
          </Text>
        </View>
        <View
          onLayout={handleMeasureVariant('veg')}
          style={[baseChipStyle, styles.dietaryPill, styles.dietaryMeasureClone]}
        >
          <Text style={[baseTextStyle, { fontWeight: '700' }]} numberOfLines={1}>
            Veg
          </Text>
        </View>
        <View
          onLayout={handleMeasureVariant('non-veg')}
          style={[baseChipStyle, styles.dietaryPill, styles.dietaryMeasureClone]}
        >
          <Text style={[baseTextStyle, { fontWeight: '700' }]} numberOfLines={1}>
            Non-Veg
          </Text>
        </View>
      </View>

      <Reanimated.View
        style={[
          styles.chip,
          compact && styles.chipCompact,
          styles.dietaryPill,
          { paddingHorizontal: 0, paddingVertical: 0 },
          dietaryPillAnimStyle,
        ]}
      >
        <ScalePressable
          style={[
            styles.chip,
            compact && styles.chipCompact,
            styles.dietaryPill,
            // Fills the pill: the labels are absolutely positioned, so they give it no width of its own
            { flexGrow: 1, backgroundColor: 'transparent', borderColor: 'transparent', borderWidth: 0 },
          ]}
          onPress={handleDietaryPress}
          accessibilityLabel="Cycle dietary filter"
          haptic="light"
        >
          <View style={styles.dietaryLabelStage}>
            <Reanimated.View style={[styles.dietaryLabelLayer, allLabelAnimStyle]}>
              <Text style={baseTextStyle} numberOfLines={1} ellipsizeMode="clip">
                Veg / Non-Veg
              </Text>
            </Reanimated.View>
            <Reanimated.View style={[styles.dietaryLabelLayer, vegLabelAnimStyle]}>
              <Text
                style={[
                  baseTextStyle,
                  { color: isDark ? '#86EFAC' : '#15803D', fontWeight: '700' },
                ]}
                numberOfLines={1}
                ellipsizeMode="clip"
              >
                Veg
              </Text>
            </Reanimated.View>
            <Reanimated.View style={[styles.dietaryLabelLayer, nonVegLabelAnimStyle]}>
              <Text
                style={[
                  baseTextStyle,
                  { color: isDark ? '#FCA5A5' : '#B91C1C', fontWeight: '700' },
                ]}
                numberOfLines={1}
                ellipsizeMode="clip"
              >
                Non-Veg
              </Text>
            </Reanimated.View>
          </View>
        </ScalePressable>
      </Reanimated.View>
    </View>
  );
});
