import React, { useEffect, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useReduceMotion } from '../utils/motionPrefs';

const POP_SPRING = { damping: 11, stiffness: 340, mass: 0.6 };

function Pop({ style, children }: { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const scale = useSharedValue(0.72);

  useEffect(() => {
    scale.value = withSpring(1, POP_SPRING);
  }, [scale]);

  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View style={[style, popStyle]}>{children}</Animated.View>;
}

/**
 * Springs its content in when `trigger` changes while `itemKey` stays the same, meaning the user
 * did something to this item. Content that merely scrolls into view renders as a plain View, so
 * list rows carry no animation cost until they are touched.
 */
export function PopIn({
  trigger,
  itemKey,
  style,
  children,
}: {
  trigger: string | number | boolean;
  itemKey?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const reduceMotion = useReduceMotion();
  const seen = useRef({ itemKey, trigger, pops: 0 });
  if (seen.current.itemKey !== itemKey) {
    seen.current = { itemKey, trigger, pops: 0 };
  } else if (seen.current.trigger !== trigger) {
    seen.current = { itemKey, trigger, pops: seen.current.pops + 1 };
  }

  if (reduceMotion || seen.current.pops === 0) return <View style={style}>{children}</View>;
  return (
    <Pop key={seen.current.pops} style={style}>
      {children}
    </Pop>
  );
}
