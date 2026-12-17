import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { hapticTick } from '../utils/haptics';
import { useReduceMotion } from '../utils/motionPrefs';

const ODOMETER_TICK_OFFSETS_MS = [0, 40, 90, 155, 240] as const;

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

interface DigitColumnProps {
  digit: number;
  cellHeight: number;
  delayMs: number;
  duration: number;
  rollOnMount: boolean;
  replayTrigger: number;
  resetKey?: string | number;
  reduceMotion: boolean;
  textStyle?: StyleProp<TextStyle>;
}

const DigitColumn = React.memo(function DigitColumn({
  digit,
  cellHeight,
  delayMs,
  duration,
  rollOnMount,
  replayTrigger,
  resetKey,
  reduceMotion,
  textStyle,
}: DigitColumnProps) {
  const translateY = useSharedValue(rollOnMount && !reduceMotion ? 0 : -digit * cellHeight);
  const prevResetKeyRef = useRef<string | number | undefined>(resetKey);

  useEffect(() => {
    const targetY = -digit * cellHeight;
    if (reduceMotion || prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      translateY.value = targetY;
      return;
    }
    if (replayTrigger > 0) {
      translateY.value = digit === 0 ? -9 * cellHeight : 0;
    }
    const anim = withTiming(targetY, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
    translateY.value = delayMs > 0 ? withDelay(delayMs, anim) : anim;
  }, [digit, cellHeight, delayMs, duration, reduceMotion, replayTrigger, resetKey, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <View style={[styles.digitWindow, { height: cellHeight }]}>
      <Animated.View style={animatedStyle}>
        {DIGITS.map((d) => (
          <View key={d} style={[styles.cellBox, { height: cellHeight }]}>
            <Text
              style={[
                textStyle,
                styles.tabular,
                styles.metricReset,
                styles.digitChar,
              ]}
            >
              {d}
            </Text>
          </View>
        ))}
      </Animated.View>
    </View>
  );
});

export interface RollingNumberProps {
  value: string;
  lineHeight?: number;
  rollOnMount?: boolean;
  replayTrigger?: number;
  duration?: number;
  staggerMs?: number;
  mountDelayMs?: number;
  haptic?: boolean;
  suppressHapticRef?: React.MutableRefObject<boolean>;
  resetKey?: string | number;
  textStyle?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

/**
 * Lightweight UI-thread Reanimated vertical rolling odometer for currency & counts.
 */
export const RollingNumber = React.memo(function RollingNumber({
  value,
  lineHeight,
  rollOnMount = false,
  replayTrigger = 0,
  duration = 380,
  staggerMs = 28,
  mountDelayMs = 0,
  haptic = false,
  suppressHapticRef,
  resetKey,
  textStyle,
  containerStyle,
}: RollingNumberProps) {
  const reduceMotion = useReduceMotion();
  const prevValueRef = useRef<string | null>(null);
  const tickTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const clearTickTimers = () => {
      for (const id of tickTimersRef.current) clearTimeout(id);
      tickTimersRef.current = [];
    };

    const prev = prevValueRef.current;
    prevValueRef.current = value;

    if (!haptic || reduceMotion || prev === null || prev === value) {
      return clearTickTimers;
    }
    if (suppressHapticRef?.current) {
      return clearTickTimers;
    }

    clearTickTimers();
    for (const offset of ODOMETER_TICK_OFFSETS_MS) {
      const id = setTimeout(() => {
        if (!suppressHapticRef?.current) {
          hapticTick();
        }
      }, offset);
      tickTimersRef.current.push(id);
    }
    return clearTickTimers;
  }, [haptic, reduceMotion, suppressHapticRef, value]);
  const chars = Array.from(value);
  const flatTextStyle = StyleSheet.flatten(textStyle) ?? {};
  const {
    flex: _flex,
    flexGrow: _flexGrow,
    flexShrink: _flexShrink,
    flexBasis: _flexBasis,
    width: _width,
    minWidth: _minWidth,
    maxWidth: _maxWidth,
    lineHeight: _lineHeight,
    margin: _margin,
    marginHorizontal: _marginHorizontal,
    marginVertical: _marginVertical,
    marginTop: _marginTop,
    marginBottom: _marginBottom,
    marginLeft: _marginLeft,
    marginRight: _marginRight,
    ...charSafeStyle
  } = flatTextStyle as TextStyle;
  const fontSize =
    typeof flatTextStyle?.fontSize === 'number'
      ? flatTextStyle.fontSize
      : typeof lineHeight === 'number'
        ? Math.max(10, Math.round(lineHeight / 1.18))
        : 16;
  const cellHeight = Math.ceil(fontSize * 1.18);

  let digitOrder = 0;

  return (
    <View style={[styles.row, { height: cellHeight }, containerStyle]} accessibilityLabel={value}>
      {chars.map((ch, idx) => {
        const code = ch.charCodeAt(0);
        if (code >= 48 && code <= 57) {
          const delayMs = mountDelayMs + digitOrder * staggerMs;
          digitOrder += 1;
          return (
            <DigitColumn
              key={`d-${chars.length - idx}`}
              digit={code - 48}
              cellHeight={cellHeight}
              delayMs={delayMs}
              duration={duration}
              rollOnMount={rollOnMount}
              replayTrigger={replayTrigger}
              resetKey={resetKey}
              reduceMotion={reduceMotion}
              textStyle={charSafeStyle}
            />
          );
        }
        return (
          <View key={`s-${idx}-${ch}`} style={[styles.cellBox, { height: cellHeight }]}>
            <Text
              style={[
                charSafeStyle,
                styles.tabular,
                styles.metricReset,
                styles.digitChar,
              ]}
            >
              {ch}
            </Text>
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
  digitWindow: {
    overflow: 'hidden',
  },
  cellBox: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  digitChar: {
    textAlign: 'center',
    includeFontPadding: false,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  metricReset: {
    includeFontPadding: false,
    textAlignVertical: 'center',
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
  },
});
