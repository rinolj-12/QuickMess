import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, type NativeGesture } from 'react-native-gesture-handler';
import Reanimated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useAppTheme } from '../utils/ThemeContext';
import { useReduceMotion } from '../utils/motionPrefs';
import { hapticDetent, hapticHeavy } from '../utils/haptics';

export const JELLY_PULL_THRESHOLD = 58;
export const JELLY_PULL_MAX = 76;
export const JELLY_REFRESH_REST = 28;

export function useJellyPullToRefresh({
  scrollY,
  refreshing,
  onRefresh,
  enabled = true,
  ignoreLeftEdgePx = 0,
  nativeScrollGesture,
  maxPullPx = JELLY_PULL_MAX,
  thresholdPx = JELLY_PULL_THRESHOLD,
  externalPullDistance,
}: {
  scrollY: SharedValue<number>;
  refreshing: boolean;
  onRefresh: () => void | Promise<unknown>;
  enabled?: boolean;
  ignoreLeftEdgePx?: number;
  nativeScrollGesture?: NativeGesture | NativeGesture[];
  maxPullPx?: number;
  thresholdPx?: number;
  externalPullDistance?: SharedValue<number>;
}) {
  const reduceMotion = useReduceMotion();
  const internalPullDistance = useSharedValue(0);
  const pullDistance = externalPullDistance ?? internalPullDistance;
  const [isAutoRefreshing, setIsAutoRefreshing] = useState(false);
  const autoRefreshingRef = useRef(false);
  const effectiveRefreshing = refreshing || isAutoRefreshing;
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const pullAnchorY = useSharedValue(0);
  const isTrackingPull = useSharedValue(false);
  const crossedThreshold = useSharedValue(false);

  const fireThresholdHaptic = useCallback(() => {
    hapticDetent();
  }, []);

  const fireRefresh = useCallback(() => {
    hapticHeavy();
    onRefresh();
  }, [onRefresh]);

  const triggerProgrammaticRefresh = useCallback(
    async (task?: () => Promise<unknown> | void) => {
      if (refreshing || autoRefreshingRef.current) return;
      autoRefreshingRef.current = true;
      setIsAutoRefreshing(true);
      try {
        if (task) {
          await Promise.resolve(task());
        } else {
          await Promise.resolve(onRefresh());
        }
      } finally {
        autoRefreshingRef.current = false;
        setIsAutoRefreshing(false);
      }
    },
    [onRefresh, refreshing],
  );

  useEffect(() => {
    if (externalPullDistance && !enabled) return;
    if (effectiveRefreshing) {
      pullDistance.value = withSpring(JELLY_REFRESH_REST, {
        damping: 12,
        stiffness: 180,
        mass: 0.78,
      });
    } else {
      crossedThreshold.value = false;
      isTrackingPull.value = false;
      pullDistance.value = withSpring(0, {
        damping: 13,
        stiffness: 170,
        mass: 0.8,
      });
    }
  }, [crossedThreshold, effectiveRefreshing, enabled, externalPullDistance, isTrackingPull, pullDistance]);

  const pullGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(enabled)
      .manualActivation(true)
      .onTouchesDown((e, stateManager) => {
        if (effectiveRefreshing || scrollY.value > 12 || e.numberOfTouches !== 1) {
          stateManager.fail();
          return;
        }
        const t = e.changedTouches[0];
        if (!t) {
          stateManager.fail();
          return;
        }
        touchStartX.value = t.absoluteX;
        touchStartY.value = t.absoluteY;
        pullAnchorY.value = -1;
        isTrackingPull.value = false;
        crossedThreshold.value = false;
      })
      .onTouchesMove((e, stateManager) => {
        if (isTrackingPull.value) {
          return;
        }
        const t = e.changedTouches[0];
        if (!t) return;

        // Fail immediately if scrolled down so native FlatList runs uncontested at 120Hz
        if (scrollY.value > 12) {
          stateManager.fail();
          return;
        }

        const dx = t.absoluteX - touchStartX.value;
        const dy = t.absoluteY - touchStartY.value;

        // Defer to left-edge drawer only when actually dragging rightward near the edge
        if (ignoreLeftEdgePx > 0 && touchStartX.value < ignoreLeftEdgePx && dx > 6 && Math.abs(dx) > Math.abs(dy)) {
          stateManager.fail();
          return;
        }

        // Let horizontal swipes (Orders/QR pager, Home sidebar, filter chips) win immediately
        if (Math.abs(dx) > 4 && Math.abs(dx) > Math.abs(dy) * 1.1) {
          stateManager.fail();
          return;
        }

        // User is scrolling down into the list: fail in 1 frame
        if (dy < -4) {
          stateManager.fail();
          return;
        }

        // While settling near top (8 < scrollY <= 12), re-anchor without activating
        if (scrollY.value > 8) {
          touchStartX.value = t.absoluteX;
          touchStartY.value = t.absoluteY;
          return;
        }

        // Activate only when at top (scrollY <= 8) and pulling downward (> 10px)
        if (dy > 10 && Math.abs(dy) > Math.abs(dx) * 1.4) {
          isTrackingPull.value = true;
          pullAnchorY.value = t.absoluteY;
          stateManager.activate();
        }
      })
      .onTouchesUp((_e, stateManager) => {
        if (!isTrackingPull.value) {
          stateManager.fail();
        }
      })
      .onUpdate((event) => {
        if (effectiveRefreshing || !isTrackingPull.value) return;
        const effectivePull = Math.max(0, event.absoluteY - pullAnchorY.value);
        if (effectivePull <= 0) {
          pullDistance.value = 0;
          crossedThreshold.value = false;
          return;
        }
        const damped = (1 - Math.exp(-effectivePull / 115)) * maxPullPx;
        const clamped = Math.max(0, Math.min(maxPullPx, damped));
        pullDistance.value = clamped;

        if (clamped >= thresholdPx && !crossedThreshold.value) {
          crossedThreshold.value = true;
          runOnJS(fireThresholdHaptic)();
        } else if (clamped < thresholdPx && crossedThreshold.value) {
          crossedThreshold.value = false;
        }
      })
      .onEnd(() => {
        const wasTracking = isTrackingPull.value;
        isTrackingPull.value = false;
        if (effectiveRefreshing || !wasTracking) return;
        if (pullDistance.value >= thresholdPx) {
          crossedThreshold.value = false;
          pullDistance.value = withSpring(JELLY_REFRESH_REST, {
            damping: 14,
            stiffness: 180,
            mass: 0.78,
          });
          runOnJS(fireRefresh)();
        } else {
          crossedThreshold.value = false;
          pullDistance.value = withSpring(0, {
            damping: 13,
            stiffness: 170,
            mass: 0.8,
          });
        }
      })
      .onFinalize(() => {
        isTrackingPull.value = false;
        pullAnchorY.value = -1;
        if (!effectiveRefreshing && pullDistance.value < thresholdPx && pullDistance.value !== 0) {
          crossedThreshold.value = false;
          pullDistance.value = withSpring(0, {
            damping: 13,
            stiffness: 170,
            mass: 0.8,
          });
        }
      });

    if (nativeScrollGesture) {
      const gestures = Array.isArray(nativeScrollGesture)
        ? nativeScrollGesture
        : [nativeScrollGesture];
      if (gestures.length > 0) {
        return pan.simultaneousWithExternalGesture(...gestures);
      }
    }
    return pan;
  }, [
    crossedThreshold,
    effectiveRefreshing,
    enabled,
    fireRefresh,
    fireThresholdHaptic,
    ignoreLeftEdgePx,
    isTrackingPull,
    maxPullPx,
    nativeScrollGesture,
    pullAnchorY,
    pullDistance,
    scrollY,
    thresholdPx,
    touchStartX,
    touchStartY,
  ]);

  return {
    pullDistance,
    pullGesture,
    reduceMotion,
    isAutoRefreshing,
    triggerProgrammaticRefresh,
  };
}

export function AccentBarRefreshIndicator({
  pullDistance,
  refreshing,
  topOffset = 0,
}: {
  pullDistance: SharedValue<number>;
  refreshing: boolean;
  topOffset?: number;
}) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const shimmer = useSharedValue(0);

  useEffect(() => {
    if (refreshing && !reduceMotion) {
      shimmer.value = -1;
      shimmer.value = withRepeat(withTiming(1, { duration: 920 }), -1, false);
    } else {
      shimmer.value = 0;
    }
  }, [reduceMotion, refreshing, shimmer]);

  const barStyle = useAnimatedStyle(() => {
    const p = pullDistance.value;
    if (refreshing) {
      return {
        width: 112,
        opacity: 1,
        transform: [{ translateY: Math.max(0, Math.min(18, p * 0.4)) }],
      };
    }
    const width = interpolate(
      p,
      [0, 6, JELLY_PULL_THRESHOLD],
      [0, 24, 130],
      Extrapolation.CLAMP,
    );
    const opacity = interpolate(
      p,
      [0, 8, JELLY_PULL_THRESHOLD * 0.85],
      [0, 0.35, 1],
      Extrapolation.CLAMP,
    );
    return {
      width,
      opacity,
      transform: [{ translateY: Math.max(0, Math.min(18, p * 0.24)) }],
    };
  });

  const pulseStyle = useAnimatedStyle(() => {
    if (!refreshing || reduceMotion) {
      return { opacity: 0, transform: [{ translateX: -48 }] };
    }
    return {
      opacity: 0.72,
      transform: [{ translateX: shimmer.value * 76 }],
    };
  });

  return (
    <View
      style={[styles.indicatorWrap, { top: topOffset + 6 }]}
      pointerEvents="none"
    >
      <Reanimated.View
        style={[
          styles.accentBar,
          {
            backgroundColor: colors.accent,
            shadowColor: colors.accentFallbackHex,
          },
          barStyle,
        ]}
      >
        <Reanimated.View style={[styles.pulseHighlight, pulseStyle]} />
      </Reanimated.View>
    </View>
  );
}

/**
 * Lightweight per-card 1:1 elastic jelly offset wrapper driven directly by `pullDistance`.
 */
export const JellyPullItem = React.memo(function JellyPullItem({
  index,
  pullDistance,
  reduceMotion,
  staggerMultiplier = 0.12,
  style,
  children,
}: {
  index: number;
  pullDistance: SharedValue<number>;
  reduceMotion: boolean;
  staggerMultiplier?: number;
  style?: any;
  children: React.ReactNode;
}) {
  const multiplier = 1 + Math.min(index, 6) * staggerMultiplier;
  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: reduceMotion ? 0 : pullDistance.value * multiplier },
    ],
  }));

  return (
    <Reanimated.View style={[style, animStyle]}>
      {children}
    </Reanimated.View>
  );
});

const styles = StyleSheet.create({
  indicatorWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 40,
    elevation: 8,
  },
  accentBar: {
    height: 3.5,
    borderRadius: 999,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.65,
    shadowRadius: 8,
    elevation: 8,
  },
  pulseHighlight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 44,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
  },
});
