import React, { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../utils/ThemeContext';
import { useReduceMotion, useVisualEffects } from '../utils/motionPrefs';

export interface ShimmerSkeletonProps {
  width?: DimensionValue;
  height: number;
  borderRadius?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

const SWEEP_WIDTH = 96;
const sharedProgress = new Animated.Value(0);
let activeConsumers = 0;
let runningLoop: Animated.CompositeAnimation | null = null;

function acquireShimmerClock(): () => void {
  activeConsumers += 1;
  if (activeConsumers === 1) {
    sharedProgress.setValue(0);
    runningLoop = Animated.loop(
      Animated.timing(sharedProgress, {
        toValue: 1,
        duration: 1200,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );
    runningLoop.start();
  }
  return () => {
    activeConsumers = Math.max(0, activeConsumers - 1);
    if (activeConsumers === 0 && runningLoop) {
      runningLoop.stop();
      runningLoop = null;
    }
  };
}

/**
 * Lightweight native Animated.View shimmer block tuned for Dark Charcoal & AMOLED Black.
 * Uses a single module-level shared clock across all mounted instances with zero SVG paint passes.
 * Renders a calm static block when Reduce Motion is ON, Visual Effects is 'balanced', or inactive.
 */
export const ShimmerSkeleton = React.memo(function ShimmerSkeleton({
  width = '100%',
  height,
  borderRadius = 8,
  active = true,
  style,
}: ShimmerSkeletonProps) {
  const { isDark, isAmoled } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const visualEffects = useVisualEffects();
  const [measuredWidth, setMeasuredWidth] = useState(200);
  const shouldAnimate = !reduceMotion && visualEffects === 'full' && active;

  useEffect(() => {
    if (!shouldAnimate) return;
    return acquireShimmerClock();
  }, [shouldAnimate]);

  const translateX = useMemo(
    () =>
      sharedProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [-SWEEP_WIDTH, measuredWidth + SWEEP_WIDTH],
      }),
    [measuredWidth],
  );

  const baseColor = !isDark
    ? '#E4E4E9'
    : isAmoled
      ? '#161619'
      : '#242428';
  const highlightColor = !isDark
    ? 'rgba(255, 255, 255, 0.48)'
    : isAmoled
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(255, 255, 255, 0.10)';

  return (
    <View
      onLayout={(ev) => {
        const w = Math.round(ev.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - measuredWidth) > 2) {
          setMeasuredWidth(w);
        }
      }}
      style={[
        styles.block,
        {
          width,
          height,
          borderRadius,
          backgroundColor: baseColor,
        },
        style,
      ]}
    >
      {shouldAnimate && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sweep,
            {
              backgroundColor: highlightColor,
              transform: [{ translateX }],
            },
          ]}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  block: {
    overflow: 'hidden',
    position: 'relative',
  },
  sweep: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: SWEEP_WIDTH,
  },
});
