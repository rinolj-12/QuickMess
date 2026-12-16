import React, { useEffect, useState } from 'react';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useAppTheme } from '../utils/ThemeContext';
import { useReduceMotion } from '../utils/motionPrefs';

export interface ShimmerSkeletonProps {
  width?: DimensionValue;
  height: number;
  borderRadius?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Lightweight UI-thread Reanimated horizontal shimmer block tuned for
 * Dark Charcoal & AMOLED Black. Renders a calm static block when Reduce Motion is ON or inactive.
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
  const [measuredWidth, setMeasuredWidth] = useState(200);
  const progress = useSharedValue(0);
  const shouldAnimate = !reduceMotion && active;

  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: 1250, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [progress, shouldAnimate]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -120 + progress.value * (measuredWidth + 240) },
    ],
  }));

  const baseColor = !isDark
    ? '#E4E4E9'
    : isAmoled
      ? '#161619'
      : '#242428';
  const peakColor = !isDark ? '#FFFFFF' : '#FFFFFF';
  const peakOpacity = !isDark ? '0.55' : isAmoled ? '0.10' : '0.12';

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
        <Animated.View style={[styles.sweep, sweepStyle]} pointerEvents="none">
          <Svg width={120} height={height}>
            <Defs>
              <LinearGradient id="shimmerGrad" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor={peakColor} stopOpacity="0" />
                <Stop offset="50%" stopColor={peakColor} stopOpacity={peakOpacity} />
                <Stop offset="100%" stopColor={peakColor} stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={120} height={height} fill="url(#shimmerGrad)" />
          </Svg>
        </Animated.View>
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
    width: 120,
  },
});
