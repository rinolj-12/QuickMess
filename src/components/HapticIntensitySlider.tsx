import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useAppTheme } from '../utils/ThemeContext';
import { hapticTick, hapticToggleOn, setHapticsIntensityMemory } from '../utils/haptics';

const MIN_INTENSITY = 0.1;
const MAX_INTENSITY = 1.0;
const THUMB_SIZE = 22;
const TRACK_HEIGHT = 6;
const PREVIEW_COOLDOWN_MS = 60;
const PREVIEW_STEP = 0.05;

export interface HapticIntensitySliderProps {
  value: number;
  disabled?: boolean;
  isDark: boolean;
  onValueChange: (next: number) => void;
  onSlidingComplete: (finalValue: number) => void;
}

export function HapticIntensitySlider({
  value,
  disabled = false,
  isDark,
  onValueChange,
  onSlidingComplete,
}: HapticIntensitySliderProps) {
  const { colors } = useAppTheme();
  const trackWidth = useSharedValue(0);
  const ratio = useSharedValue((value - MIN_INTENSITY) / (MAX_INTENSITY - MIN_INTENSITY));
  const thumbScale = useSharedValue(1);
  const lastPreviewAtRef = useRef(0);
  const lastPreviewValRef = useRef(value);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (draggingRef.current) return;
    const clamped = Math.max(MIN_INTENSITY, Math.min(MAX_INTENSITY, value));
    ratio.value = (clamped - MIN_INTENSITY) / (MAX_INTENSITY - MIN_INTENSITY);
    lastPreviewValRef.current = clamped;
  }, [ratio, value]);

  const handleLayout = useCallback(
    (ev: LayoutChangeEvent) => {
      const w = ev.nativeEvent.layout.width;
      if (w > 0) {
        trackWidth.value = w;
      }
    },
    [trackWidth],
  );

  const emitDrag = useCallback(
    (nextRatio: number) => {
      const raw = MIN_INTENSITY + nextRatio * (MAX_INTENSITY - MIN_INTENSITY);
      const rounded = Math.max(MIN_INTENSITY, Math.min(MAX_INTENSITY, Math.round(raw * 100) / 100));
      setHapticsIntensityMemory(rounded);
      onValueChange(rounded);

      const now = Date.now();
      const delta = Math.abs(rounded - lastPreviewValRef.current);
      if (delta >= PREVIEW_STEP && now - lastPreviewAtRef.current >= PREVIEW_COOLDOWN_MS) {
        lastPreviewAtRef.current = now;
        lastPreviewValRef.current = rounded;
        hapticTick();
      }
    },
    [onValueChange],
  );

  const emitComplete = useCallback(
    (nextRatio: number) => {
      draggingRef.current = false;
      const raw = MIN_INTENSITY + nextRatio * (MAX_INTENSITY - MIN_INTENSITY);
      const rounded = Math.max(MIN_INTENSITY, Math.min(MAX_INTENSITY, Math.round(raw * 100) / 100));
      setHapticsIntensityMemory(rounded);
      onValueChange(rounded);
      onSlidingComplete(rounded);
      lastPreviewValRef.current = rounded;
      hapticToggleOn();
    },
    [onSlidingComplete, onValueChange],
  );

  const markDragStart = useCallback(() => {
    draggingRef.current = true;
  }, []);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .minDistance(0)
        .hitSlop({ top: 14, bottom: 14, left: 10, right: 10 })
        .onBegin((ev) => {
          'worklet';
          if (trackWidth.value <= 0) return;
          const next = Math.max(0, Math.min(1, ev.x / trackWidth.value));
          ratio.value = next;
          thumbScale.value = withSpring(1.18, { damping: 16, stiffness: 360 });
          runOnJS(markDragStart)();
          runOnJS(emitDrag)(next);
        })
        .onUpdate((ev) => {
          'worklet';
          if (trackWidth.value <= 0) return;
          const next = Math.max(0, Math.min(1, ev.x / trackWidth.value));
          ratio.value = next;
          runOnJS(emitDrag)(next);
        })
        .onFinalize(() => {
          'worklet';
          thumbScale.value = withSpring(1, { damping: 16, stiffness: 360 });
          runOnJS(emitComplete)(ratio.value);
        }),
    [disabled, emitComplete, emitDrag, markDragStart, ratio, thumbScale, trackWidth],
  );

  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.max(0, Math.min(1, ratio.value)) * 100}%`,
  }));

  const thumbStyle = useAnimatedStyle(() => {
    const usable = Math.max(0, trackWidth.value - THUMB_SIZE);
    return {
      transform: [
        { translateX: ratio.value * usable },
        { scale: thumbScale.value },
      ],
    };
  });

  const inactiveTrackBg = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(17, 17, 19, 0.12)';

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[styles.touchArea, disabled && styles.disabled]}
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Vibration Intensity"
        accessibilityState={{ disabled }}
        accessibilityValue={{
          min: 10,
          max: 100,
          now: Math.round(value * 100),
          text: `${Math.round(value * 100)}%`,
        }}
      >
        <View style={[styles.track, { backgroundColor: inactiveTrackBg }]}>
          <Animated.View
            style={[
              styles.fill,
              { backgroundColor: colors.accent },
              fillStyle,
            ]}
          />
        </View>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              backgroundColor: isDark ? '#FFFFFF' : colors.accent,
              borderColor: colors.accent,
            },
            thumbStyle,
          ]}
        />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  touchArea: {
    height: 36,
    justifyContent: 'center',
    position: 'relative',
  },
  disabled: {
    opacity: 0.4,
  },
  track: {
    height: TRACK_HEIGHT,
    borderRadius: 999,
    overflow: 'hidden',
  },
  fill: {
    height: TRACK_HEIGHT,
    borderRadius: 999,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
    elevation: 4,
  },
});
