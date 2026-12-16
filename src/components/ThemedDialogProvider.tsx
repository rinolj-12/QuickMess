import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { hapticReject, hapticSuccess } from '../utils/haptics';
import { AnimatedModalShell, hasActiveNativeModal } from './AnimatedModalShell';
import { ScalePressable } from './ScalePressable';

export type DialogTone = 'info' | 'warning' | 'danger' | 'success';
export type DialogActionVariant = 'primary' | 'danger' | 'secondary';

export interface DialogAction {
  label: string;
  variant?: DialogActionVariant;
  onPress?: () => void;
}

export interface DialogOptions {
  title: string;
  message?: string;
  tone?: DialogTone;
  actions?: DialogAction[];
  dismissible?: boolean;
}

interface ThemedDialogContextValue {
  showDialog: (options: DialogOptions) => void;
  hideDialog: () => void;
}

const ThemedDialogContext = createContext<ThemedDialogContextValue>({
  showDialog: () => {},
  hideDialog: () => {},
});

export function useThemedDialog(): ThemedDialogContextValue {
  return useContext(ThemedDialogContext);
}

const TONE_META: Record<
  DialogTone,
  { icon: React.ComponentProps<typeof Ionicons>['name']; darkFg: string; lightFg: string; darkBg: string; lightBg: string }
> = {
  info: {
    icon: 'information-circle',
    darkFg: '#60A5FA',
    lightFg: '#2563EB',
    darkBg: 'rgba(59, 130, 246, 0.16)',
    lightBg: 'rgba(37, 99, 235, 0.12)',
  },
  warning: {
    icon: 'alert-circle',
    darkFg: '#FBBF24',
    lightFg: '#D97706',
    darkBg: 'rgba(245, 158, 11, 0.16)',
    lightBg: 'rgba(217, 119, 6, 0.12)',
  },
  danger: {
    icon: 'warning',
    darkFg: '#F87171',
    lightFg: '#DC2626',
    darkBg: 'rgba(239, 68, 68, 0.16)',
    lightBg: 'rgba(220, 38, 38, 0.12)',
  },
  success: {
    icon: 'checkmark-circle',
    darkFg: '#4ADE80',
    lightFg: '#16A34A',
    darkBg: 'rgba(34, 197, 94, 0.16)',
    lightBg: 'rgba(22, 163, 74, 0.12)',
  },
};

export function ThemedDialogProvider({ children }: { children: React.ReactNode }) {
  const { isDark, colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isDark, colors), [isDark, colors]);

  const [visible, setVisible] = useState(false);
  const [renderedDialog, setRenderedDialog] = useState<DialogOptions | null>(null);
  const [useNativeForDialog, setUseNativeForDialog] = useState(false);
  const visibleRef = useRef(false);
  const dialogSeqRef = useRef(0);
  const closingSeqRef = useRef(0);

  const showDialog = useCallback((options: DialogOptions) => {
    dialogSeqRef.current += 1;
    visibleRef.current = true;
    // Promote to native <Modal> only when another native modal sheet is currently visible
    // so the dialog never renders behind Android's native Dialog window.
    setUseNativeForDialog(hasActiveNativeModal());
    setRenderedDialog(options);
    setVisible(true);
    const t = options.tone ?? 'info';
    if (t === 'warning' || t === 'danger') {
      hapticReject();
    } else if (t === 'success') {
      hapticSuccess();
    }
  }, []);

  const hideDialog = useCallback(() => {
    closingSeqRef.current = dialogSeqRef.current;
    visibleRef.current = false;
    setVisible(false);
  }, []);

  const handleClosed = useCallback(() => {
    if (!visibleRef.current && closingSeqRef.current === dialogSeqRef.current) {
      setRenderedDialog(null);
    }
  }, []);

  const contextValue = useMemo(
    () => ({ showDialog, hideDialog }),
    [showDialog, hideDialog],
  );

  const tone = renderedDialog?.tone ?? 'info';
  const toneMeta = TONE_META[tone];
  const actions: DialogAction[] =
    renderedDialog?.actions && renderedDialog.actions.length > 0
      ? renderedDialog.actions
      : [{ label: 'Got It', variant: 'primary' }];
  const dismissible = renderedDialog?.dismissible !== false;

  return (
    <ThemedDialogContext.Provider value={contextValue}>
      {children}
      <AnimatedModalShell
        visible={visible}
        variant="sheet"
        useNativeModal={useNativeForDialog}
        swipeToDismiss={dismissible}
        dismissible={dismissible}
        onRequestClose={() => {
          if (dismissible) hideDialog();
        }}
        onClosed={handleClosed}
        contentStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}
      >
        <View style={styles.handle} />

        <View style={styles.headerRow}>
          <View
            style={[
              styles.toneIconBox,
              { backgroundColor: isDark ? toneMeta.darkBg : toneMeta.lightBg },
            ]}
          >
            <Ionicons
              name={toneMeta.icon}
              size={22}
              color={isDark ? toneMeta.darkFg : toneMeta.lightFg}
            />
          </View>
          <Text style={styles.title}>{renderedDialog?.title ?? ''}</Text>
        </View>

        {renderedDialog?.message ? (
          <Text style={styles.message}>{renderedDialog.message}</Text>
        ) : null}

        <View style={styles.actionsRow}>
          {actions.map((action, idx) => {
            const variant = action.variant ?? (idx === actions.length - 1 ? 'primary' : 'secondary');
            const btnStyle =
              variant === 'danger'
                ? styles.btnDanger
                : variant === 'secondary'
                  ? styles.btnSecondary
                  : styles.btnPrimary;
            const txtStyle =
              variant === 'danger'
                ? styles.btnDangerText
                : variant === 'secondary'
                  ? styles.btnSecondaryText
                  : styles.btnPrimaryText;
            return (
              <ScalePressable
                key={`${action.label}-${idx}`}
                style={[styles.btn, btnStyle]}
                haptic={variant === 'danger' ? 'medium' : 'light'}
                onPress={() => {
                  hideDialog();
                  action.onPress?.();
                }}
              >
                <Text style={txtStyle}>{action.label}</Text>
              </ScalePressable>
            );
          })}
        </View>
      </AnimatedModalShell>
    </ThemedDialogContext.Provider>
  );
}

const createStyles = (isDark: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 28,
    },
    handle: {
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(17, 17, 19, 0.16)',
      alignSelf: 'center',
      marginBottom: 16,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginBottom: 8,
    },
    toneIconBox: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      flex: 1,
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    message: {
      fontSize: 13.5,
      lineHeight: 20,
      color: colors.textSecondary,
      marginBottom: 20,
    },
    actionsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    btn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnPrimary: {
      backgroundColor: colors.accent,
    },
    btnSecondary: {
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    btnDanger: {
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.36)' : '#FECACA',
    },
    btnPrimaryText: {
      color: colors.onAccent,
      fontSize: 14,
      fontWeight: '800',
    },
    btnSecondaryText: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
    },
    btnDangerText: {
      color: isDark ? '#F87171' : '#DC2626',
      fontSize: 14,
      fontWeight: '800',
    },
  });
