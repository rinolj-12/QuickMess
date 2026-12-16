import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedModalShell } from './AnimatedModalShell';
import { ScalePressable } from './ScalePressable';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';

export interface QrPassModalProps {
  visible: boolean;
  qrUri: string | null;
  loading?: boolean;
  orderId: string | null;
  mealSlot?: string | null;
  itemSummary?: string | null;
  brightnessBoosted?: boolean;
  onClose: () => void;
}

/**
 * Option A — Digital Meal Pass Card (Centered Modal, no Share button).
 * Uses `ThemeContext` tokens across all 4 themes and accent presets.
 */
export function QrPassModal({
  visible,
  qrUri,
  loading = false,
  orderId,
  mealSlot,
  itemSummary,
  brightnessBoosted = false,
  onClose,
}: QrPassModalProps) {
  const { isDark, colors } = useAppTheme();
  const styles = useMemo(() => createStyles(isDark, colors), [isDark, colors]);

  const titleLabel = mealSlot
    ? `${toDisplayTitleCase(mealSlot)} Pass`
    : 'Meal Pass';

  return (
    <AnimatedModalShell
      visible={visible}
      variant="center"
      onRequestClose={onClose}
      contentStyle={styles.modalFrame}
    >
        <View style={styles.card}>
          {/* Header: Meal slot pass title + Valid status pill */}
          <View style={styles.headerRow}>
            <Text style={styles.passTitle} numberOfLines={1}>
              {titleLabel}
            </Text>
            <View style={styles.validPill}>
              <View style={styles.validDot} />
              <Text style={styles.validText}>Valid</Text>
            </View>
          </View>

          {/* Item Summary */}
          {itemSummary ? (
            <Text style={styles.itemSummary} numberOfLines={2}>
              {itemSummary}
            </Text>
          ) : null}

          {/* Rounded White QR Container with Corner Framing */}
          <View style={styles.qrFrameOuter}>
            <View style={[styles.corner, styles.cornerTL]} pointerEvents="none" />
            <View style={[styles.corner, styles.cornerTR]} pointerEvents="none" />
            <View style={[styles.corner, styles.cornerBL]} pointerEvents="none" />
            <View style={[styles.corner, styles.cornerBR]} pointerEvents="none" />

            {loading || !qrUri ? (
              <View style={styles.qrPlaceholder}>
                <ActivityIndicator size="large" color="#111113" />
                <Text style={styles.qrLoadingText}>Loading pass…</Text>
              </View>
            ) : (
              <Image
                source={{ uri: qrUri }}
                style={styles.qrImage}
                resizeMode="contain"
              />
            )}
          </View>

          {/* Brightness boost hint */}
          {brightnessBoosted && (
            <View style={styles.brightnessRow}>
              <Ionicons name="sunny-outline" size={13} color={colors.textMuted} />
              <Text style={styles.brightnessText}>Screen brightness boosted</Text>
            </View>
          )}

          {/* Muted Order ID */}
          {orderId ? (
            <Text style={styles.orderIdText} selectable>
              Order #{orderId}
            </Text>
          ) : null}

          {/* Clean Pill Close Button */}
          <ScalePressable
            style={styles.closeBtn}
            onPress={onClose}
            accessibilityLabel="Close QR Pass"
          >
            <Text style={styles.closeBtnText}>Close</Text>
          </ScalePressable>
        </View>
    </AnimatedModalShell>
  );
}

const createStyles = (isDark: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    modalFrame: {
      maxWidth: 380,
    },
    card: {
      width: '100%',
      maxWidth: 380,
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: 22,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
    },
    headerRow: {
      width: '100%',
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    passTitle: {
      flex: 1,
      fontSize: 19,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.2,
    },
    validPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(34, 197, 94, 0.16)' : '#DCFCE7',
    },
    validDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: isDark ? '#22C55E' : '#16A34A',
    },
    validText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#4ADE80' : '#15803D',
    },
    itemSummary: {
      width: '100%',
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textSecondary,
      marginTop: 6,
      lineHeight: 19,
    },
    qrFrameOuter: {
      marginTop: 18,
      width: '100%',
      maxWidth: 264,
      aspectRatio: 1,
      backgroundColor: '#FFFFFF',
      borderRadius: 20,
      padding: 20,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: isDark ? 0.28 : 0.10,
      shadowRadius: 16,
      elevation: 4,
    },
    corner: {
      position: 'absolute',
      width: 18,
      height: 18,
      borderColor: colors.accent,
      opacity: 0.72,
    },
    cornerTL: {
      top: 9,
      left: 9,
      borderTopWidth: 2.5,
      borderLeftWidth: 2.5,
      borderTopLeftRadius: 10,
    },
    cornerTR: {
      top: 9,
      right: 9,
      borderTopWidth: 2.5,
      borderRightWidth: 2.5,
      borderTopRightRadius: 10,
    },
    cornerBL: {
      bottom: 9,
      left: 9,
      borderBottomWidth: 2.5,
      borderLeftWidth: 2.5,
      borderBottomLeftRadius: 10,
    },
    cornerBR: {
      bottom: 9,
      right: 9,
      borderBottomWidth: 2.5,
      borderRightWidth: 2.5,
      borderBottomRightRadius: 10,
    },
    qrImage: {
      width: '100%',
      height: '100%',
    },
    qrPlaceholder: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
    },
    qrLoadingText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#5C5C63',
    },
    brightnessRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 14,
    },
    brightnessText: {
      fontSize: 11.5,
      fontWeight: '500',
      color: colors.textMuted,
    },
    orderIdText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.textMuted,
      marginTop: 8,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
    },
    closeBtn: {
      width: '100%',
      height: 46,
      marginTop: 18,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
  });
