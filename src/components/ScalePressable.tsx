import React, { useCallback } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { hapticLight, hapticMedium, hapticSuccess } from '../utils/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const PRESS_SPRING_CONFIG = {
  damping: 18,
  stiffness: 380,
  mass: 0.72,
};

export interface ScalePressableProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  pressedScale?: number;
  haptic?: 'light' | 'medium' | 'success' | 'none';
  children: React.ReactNode;
}

/**
 * Tactile UI-thread press-down wrapper (deeper 0.945 scale + crisp spring).
 * Pass `pressedScale={0.975}` for full-width cards/rows.
 */
export const ScalePressable = React.memo(function ScalePressable({
  style,
  scaleTo = 0.945,
  pressedScale,
  haptic = 'light',
  onPressIn,
  onPressOut,
  onPress,
  disabled,
  children,
  ...rest
}: ScalePressableProps) {
  const targetScale = pressedScale ?? scaleTo;
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = useCallback(
    (ev: GestureResponderEvent) => {
      if (!disabled) {
        scale.value = withSpring(targetScale, PRESS_SPRING_CONFIG);
      }
      onPressIn?.(ev);
    },
    [disabled, onPressIn, scale, targetScale],
  );

  const handlePressOut = useCallback(
    (ev: GestureResponderEvent) => {
      scale.value = withSpring(1, PRESS_SPRING_CONFIG);
      onPressOut?.(ev);
    },
    [onPressOut, scale],
  );

  const handlePress = useCallback(
    (ev: GestureResponderEvent) => {
      if (!disabled) {
        if (haptic === 'light') hapticLight();
        else if (haptic === 'medium') hapticMedium();
        else if (haptic === 'success') hapticSuccess();
      }
      onPress?.(ev);
    },
    [disabled, haptic, onPress],
  );

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      style={[style, animatedStyle]}
    >
      {children}
    </AnimatedPressable>
  );
});
