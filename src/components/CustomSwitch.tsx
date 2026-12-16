import React, { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../utils/ThemeContext';
import { hapticTick, hapticToggleOn } from '../utils/haptics';
import { useReduceMotion } from '../utils/motionPrefs';

interface CustomSwitchProps {
  value: boolean;
  onValueChange: (val: boolean) => void;
  isDark: boolean;
  disabled?: boolean;
  haptic?: boolean;
}

export default function CustomSwitch({
  value,
  onValueChange,
  isDark,
  disabled = false,
  haptic = true,
}: CustomSwitchProps) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    const target = value ? 1 : 0;
    if (reduceMotion) {
      progress.value = withTiming(target, { duration: 100 });
    } else {
      progress.value = withSpring(target, {
        damping: 18,
        stiffness: 340,
        mass: 0.72,
      });
    }
  }, [progress, reduceMotion, value]);

  const thumbAnimStyle = useAnimatedStyle(() => ({
    // 56 width - 24 thumb - 2 border = 30 inner travel; 3px..27px keeps balanced track padding.
    transform: [{ translateX: interpolate(progress.value, [0, 1], [3, 27]) }],
  }));

  const trackBg = value
    ? colors.accentSoft
    : isDark
      ? '#2C2C30'
      : '#D4D4D8';
  const trackBorder = value
    ? colors.accentBorder
    : isDark
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(17, 17, 19, 0.08)';
  const thumbBg = value
    ? colors.accent
    : isDark
      ? '#9A9AA0'
      : '#FFFFFF';

  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        if (!disabled) {
          const next = !value;
          if (haptic) {
            if (next) hapticToggleOn();
            else hapticTick();
          }
          onValueChange(next);
        }
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      style={({ pressed }) => [
        styles.track,
        {
          backgroundColor: trackBg,
          borderColor: trackBorder,
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
      ]}
    >
      <Animated.View
        style={[
          styles.thumb,
          { backgroundColor: thumbBg },
          thumbAnimStyle,
        ]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 56,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center',
  },
  thumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    position: 'absolute',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
});
