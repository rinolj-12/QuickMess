import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../utils/ThemeContext';
import { hapticDetent, hapticReject } from '../utils/haptics';
import { useReduceMotion } from '../utils/motionPrefs';

const DEFAULT_SHEET_EXIT_Y = 480;
const SHEET_EXIT_PADDING = 48;

// Tracks how many native <Modal> shells are currently mounted so ThemedDialogProvider
// can stay in-view (zero attach spike) on normal screens and automatically promote
// to a native <Modal> only when a dialog must render above an open native sheet.
let activeNativeModalCount = 0;
const nativeModalListeners = new Set<() => void>();

function notifyNativeModalListeners() {
  for (const fn of nativeModalListeners) fn();
}

export function hasActiveNativeModal(): boolean {
  return activeNativeModalCount > 0;
}

export function subscribeActiveNativeModal(listener: () => void): () => void {
  nativeModalListeners.add(listener);
  return () => {
    nativeModalListeners.delete(listener);
  };
}

export interface AnimatedModalShellProps {
  visible: boolean;
  onRequestClose: () => void;
  onClosed?: () => void;
  variant?: 'center' | 'sheet';
  swipeToDismiss?: boolean;
  /** When false, backdrop taps and hardware back do not start a dismiss animation or call onRequestClose. */
  dismissible?: boolean;
  /** When false, renders as a root-level in-view overlay instead of a native Android/iOS Modal window. */
  useNativeModal?: boolean;
  backdropStyle?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Lightweight UI-thread Reanimated modal shell supporting 'center' (spring scale 0.92->1.0)
 * and 'sheet' (spring slide-up with optional 1:1 swipe-down-to-dismiss).
 *
 * Performance details:
 * - Backdrop scrim is a sibling Animated.View (never wraps content), avoiding Android
 *   full-screen offscreen alpha compositing (saveLayer) during transitions and drags.
 * - Backdrop tap and hardware back start the UI-thread exit animation immediately before
 *   invoking onRequestClose(), so heavy parent screens never block the first exit frames.
 */
export function AnimatedModalShell({
  visible,
  onRequestClose,
  onClosed,
  variant = 'center',
  swipeToDismiss = false,
  dismissible = true,
  useNativeModal = true,
  backdropStyle,
  contentStyle,
  children,
}: AnimatedModalShellProps) {
  const { isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [modalVisible, setModalVisible] = useState(visible);
  const [isDismissing, setIsDismissing] = useState(false);
  const modalVisibleRef = useRef(visible);
  const isDismissingRef = useRef(false);
  const openRafRef = useRef<number | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;

  const backdropOpacity = useSharedValue(0);
  const scale = useSharedValue(variant === 'center' ? 0.92 : 1);
  const translateY = useSharedValue(variant === 'sheet' ? 120 : 16);
  const sheetHeight = useSharedValue(DEFAULT_SHEET_EXIT_Y);
  const crossedDismissThreshold = useSharedValue(false);

  const cancelPendingOpenRaf = useCallback(() => {
    if (openRafRef.current !== null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
  }, []);

  const setModalVisibleSafe = useCallback((next: boolean) => {
    modalVisibleRef.current = next;
    setModalVisible(next);
  }, []);

  const finishClose = useCallback(() => {
    isDismissingRef.current = false;
    setIsDismissing(false);
    setModalVisibleSafe(false);
    onClosedRef.current?.();
  }, [setModalVisibleSafe]);

  const finishInteractiveClose = useCallback(() => {
    isDismissingRef.current = false;
    setIsDismissing(false);
    setModalVisibleSafe(false);
    onRequestCloseRef.current();
    onClosedRef.current?.();
  }, [setModalVisibleSafe]);

  const startExitAnimation = useCallback(
    (notifyParentOnFinish: boolean) => {
      cancelPendingOpenRaf();
      if (isDismissingRef.current) return;

      const onDone = notifyParentOnFinish ? finishInteractiveClose : finishClose;

      if (reduceMotion) {
        backdropOpacity.value = 0;
        scale.value = variant === 'center' ? 0.92 : 1;
        translateY.value = variant === 'sheet' ? 120 : 16;
        onDone();
        return;
      }

      isDismissingRef.current = true;
      setIsDismissing(true);
      cancelAnimation(backdropOpacity);
      cancelAnimation(scale);
      cancelAnimation(translateY);

      if (variant === 'sheet') {
        const exitY = Math.max(sheetHeight.value + SHEET_EXIT_PADDING, 360);
        backdropOpacity.value = withTiming(0, {
          duration: 210,
          easing: Easing.out(Easing.quad),
        });
        translateY.value = withTiming(
          exitY,
          {
            duration: 230,
            easing: Easing.bezier(0.32, 0, 0.67, 0),
          },
          (finished) => {
            if (finished) runOnJS(onDone)();
          },
        );
      } else {
        backdropOpacity.value = withTiming(0, {
          duration: 180,
          easing: Easing.out(Easing.quad),
        });
        scale.value = withTiming(
          0.92,
          {
            duration: 180,
            easing: Easing.bezier(0.32, 0, 0.67, 0),
          },
          (finished) => {
            if (finished) runOnJS(onDone)();
          },
        );
        translateY.value = withTiming(12, {
          duration: 180,
          easing: Easing.bezier(0.32, 0, 0.67, 0),
        });
      }
    },
    [
      backdropOpacity,
      cancelPendingOpenRaf,
      finishClose,
      finishInteractiveClose,
      reduceMotion,
      scale,
      sheetHeight,
      translateY,
      variant,
    ],
  );

  const handleInteractiveDismiss = useCallback(() => {
    if (!dismissibleRef.current) {
      hapticReject();
      return;
    }
    if (!modalVisibleRef.current || isDismissingRef.current) return;
    startExitAnimation(true);
  }, [startExitAnimation]);

  useEffect(() => {
    if (visible) {
      isDismissingRef.current = false;
      setIsDismissing(false);
      const wasHidden = !modalVisibleRef.current;
      setModalVisibleSafe(true);

      const runEnter = () => {
        if (reduceMotion) {
          backdropOpacity.value = 1;
          scale.value = 1;
          translateY.value = 0;
          return;
        }
        cancelAnimation(backdropOpacity);
        cancelAnimation(scale);
        cancelAnimation(translateY);

        if (variant === 'sheet') {
          translateY.value = 120;
          scale.value = 1;
        } else {
          scale.value = 0.92;
          translateY.value = 16;
        }

        backdropOpacity.value = withTiming(1, {
          duration: 210,
          easing: Easing.out(Easing.quad),
        });
        scale.value = withSpring(1, { damping: 18, stiffness: 280, mass: 0.76 });
        translateY.value = withSpring(0, { damping: 21, stiffness: 280, mass: 0.82 });
      };

      cancelPendingOpenRaf();
      if (wasHidden && useNativeModal && !reduceMotion) {
        // Let the native Modal window attach for one frame so the first spring frame isn't eaten.
        backdropOpacity.value = 0;
        translateY.value = variant === 'sheet' ? 120 : 16;
        scale.value = variant === 'center' ? 0.92 : 1;
        openRafRef.current = requestAnimationFrame(() => {
          openRafRef.current = null;
          runEnter();
        });
      } else {
        runEnter();
      }
      return;
    }

    if (!modalVisibleRef.current) return;
    if (isDismissingRef.current) return;

    startExitAnimation(false);
  }, [
    backdropOpacity,
    cancelPendingOpenRaf,
    reduceMotion,
    scale,
    setModalVisibleSafe,
    startExitAnimation,
    translateY,
    useNativeModal,
    variant,
    visible,
  ]);

  useEffect(() => {
    if (!useNativeModal || !modalVisible) return;
    activeNativeModalCount += 1;
    notifyNativeModalListeners();
    return () => {
      activeNativeModalCount = Math.max(0, activeNativeModalCount - 1);
      notifyNativeModalListeners();
    };
  }, [modalVisible, useNativeModal]);

  useEffect(() => {
    if (useNativeModal || !modalVisible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleInteractiveDismiss();
      return true;
    });
    return () => sub.remove();
  }, [handleInteractiveDismiss, modalVisible, useNativeModal]);

  useEffect(() => {
    return () => {
      cancelPendingOpenRaf();
    };
  }, [cancelPendingOpenRaf]);

  const handleContentLayout = useCallback(
    (ev: LayoutChangeEvent) => {
      const h = ev.nativeEvent.layout.height;
      if (h > 0) {
        sheetHeight.value = h;
      }
    },
    [sheetHeight],
  );

  const canSwipe = variant === 'sheet' && swipeToDismiss && dismissible;

  const markSwipingClosed = useCallback(() => {
    cancelPendingOpenRaf();
    isDismissingRef.current = true;
    setIsDismissing(true);
  }, [cancelPendingOpenRaf]);

  const fireDismissDetent = useCallback(() => {
    hapticDetent();
  }, []);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canSwipe)
        .activeOffsetY([-8, 8])
        .onUpdate((e) => {
          if (e.translationY < 0) {
            // Subtle upward rubber-band resistance
            translateY.value = -Math.min(28, Math.pow(-e.translationY, 0.72));
            backdropOpacity.value = 1;
            if (crossedDismissThreshold.value) {
              crossedDismissThreshold.value = false;
            }
          } else {
            const dragRange = Math.max(sheetHeight.value, 280);
            translateY.value = e.translationY;
            backdropOpacity.value = interpolate(
              e.translationY,
              [0, dragRange],
              [1, 0],
              Extrapolation.CLAMP,
            );
            // Edge-trigger detent once past 80px; hysteresis reset below 65px
            if (e.translationY > 80 && !crossedDismissThreshold.value) {
              crossedDismissThreshold.value = true;
              runOnJS(fireDismissDetent)();
            } else if (e.translationY < 65 && crossedDismissThreshold.value) {
              crossedDismissThreshold.value = false;
            }
          }
        })
        .onEnd((e) => {
          crossedDismissThreshold.value = false;
          if (e.translationY > 80 || (e.velocityY > 600 && e.translationY > 16)) {
            runOnJS(markSwipingClosed)();
            const exitY = Math.max(sheetHeight.value + SHEET_EXIT_PADDING, 360);
            backdropOpacity.value = withTiming(0, {
              duration: 190,
              easing: Easing.out(Easing.quad),
            });
            translateY.value = withTiming(
              exitY,
              {
                duration: 210,
                easing: Easing.out(Easing.cubic),
              },
              (finished) => {
                if (finished) runOnJS(finishInteractiveClose)();
              },
            );
          } else {
            translateY.value = withSpring(0, { damping: 21, stiffness: 300, mass: 0.76 });
            backdropOpacity.value = withTiming(1, {
              duration: 190,
              easing: Easing.out(Easing.quad),
            });
          }
        }),
    [backdropOpacity, canSwipe, crossedDismissThreshold, finishInteractiveClose, fireDismissDetent, markSwipingClosed, sheetHeight, translateY],
  );

  const animBackdrop = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const animContent = useAnimatedStyle(() => ({
    transform: [
      { translateY: translateY.value },
      { scale: variant === 'center' ? scale.value : 1 },
    ],
  }));

  const sheetBody = (
    <Animated.View
      onLayout={handleContentLayout}
      pointerEvents={isDismissing ? 'none' : 'auto'}
      style={[
        variant === 'center' && styles.centerContentFrame,
        contentStyle,
        animContent,
      ]}
    >
      {children}
    </Animated.View>
  );

  if (!modalVisible) return null;

  const overlayContent = (
    <View
      style={[
        styles.backdropBase,
        {
          justifyContent: variant === 'sheet' ? 'flex-end' : 'center',
          alignItems: variant === 'sheet' ? 'stretch' : 'center',
          paddingHorizontal: variant === 'center' ? 20 : 0,
        },
      ]}
    >
      {/* Separate sibling scrim layer avoids Android saveLayer alpha compositing over sheet content */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(17, 17, 19, 0.42)',
          },
          backdropStyle,
          animBackdrop,
        ]}
      />
      <Pressable
        style={StyleSheet.absoluteFill}
        pointerEvents={isDismissing ? 'none' : 'auto'}
        onPress={handleInteractiveDismiss}
      />
      {canSwipe ? (
        <GestureDetector gesture={panGesture}>{sheetBody}</GestureDetector>
      ) : (
        sheetBody
      )}
    </View>
  );

  if (!useNativeModal) {
    return (
      <View
        style={[StyleSheet.absoluteFill, styles.inViewOverlayRoot]}
        pointerEvents={isDismissing ? 'none' : 'box-none'}
      >
        {overlayContent}
      </View>
    );
  }

  return (
    <Modal
      visible={modalVisible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleInteractiveDismiss}
    >
      <GestureHandlerRootView style={styles.rootFlex}>
        {overlayContent}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  rootFlex: {
    flex: 1,
  },
  inViewOverlayRoot: {
    zIndex: 9999,
    elevation: 32,
  },
  backdropBase: {
    flex: 1,
  },
  centerContentFrame: {
    width: '100%',
    maxWidth: 400,
    alignSelf: 'center',
  },
});
