import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { demoStore, useDemoMode } from '../stores/demoStore';
import { useAppTheme } from '../utils/ThemeContext';
import { hapticTap } from '../utils/haptics';
import { ScalePressable } from './ScalePressable';

interface DemoModeBannerProps {
  onExit?: () => void;
  compact?: boolean;
}

export function DemoModeBanner({ onExit, compact = false }: DemoModeBannerProps) {
  const active = useDemoMode();
  const { isDark } = useAppTheme();

  if (!active) return null;

  const bg = isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.12)';
  const border = isDark ? 'rgba(245, 158, 11, 0.35)' : 'rgba(217, 119, 6, 0.35)';
  const fg = isDark ? '#FBBF24' : '#B45309';
  const btnBg = isDark ? 'rgba(245, 158, 11, 0.22)' : 'rgba(217, 119, 6, 0.16)';

  return (
    <View
      style={[
        styles.banner,
        compact && styles.bannerCompact,
        { backgroundColor: bg, borderColor: border },
      ]}
      accessibilityLabel="Demo mode active, simulated data"
    >
      <View style={styles.left}>
        <Ionicons name="flask-outline" size={14} color={fg} />
        <Text style={[styles.label, { color: fg }]} numberOfLines={1}>
          DEMO MODE · Simulated Data
        </Text>
      </View>
      <ScalePressable
        haptic="none"
        onPress={() => {
          hapticTap();
          demoStore.disable();
          onExit?.();
        }}
        style={[styles.exitBtn, { backgroundColor: btnBg }]}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityRole="button"
        accessibilityLabel="Exit Demo Mode"
      >
        <Text style={[styles.exitText, { color: fg }]}>Exit</Text>
      </ScalePressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginHorizontal: 16,
    marginTop: 6,
    marginBottom: 4,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
  },
  bannerCompact: {
    marginHorizontal: 14,
    marginTop: 4,
    marginBottom: 2,
    paddingVertical: 5,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  label: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  exitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
  },
  exitText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
