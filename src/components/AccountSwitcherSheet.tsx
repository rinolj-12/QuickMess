import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import {
  getActiveAccount,
  getSavedAccounts,
  removeAccount,
  type StoredAccount,
} from '../utils/accountVault';
import { canSwitchAccount, switchAccount } from '../utils/accountSwitch';
import { hapticConfirm, hapticTap } from '../utils/haptics';
import { AnimatedModalShell } from './AnimatedModalShell';
import { ScalePressable } from './ScalePressable';
import { useThemedDialog } from './ThemedDialogProvider';

function formatDisplayName(rawName: string | undefined, nickname: string): string {
  const nick = nickname.trim();
  if (nick) return nick;
  const clean = (rawName ?? '').trim();
  if (!clean) return '';
  return clean.split(/\s+/)[0] || clean;
}

export interface AccountSwitcherSheetProps {
  visible: boolean;
  onClose: () => void;
  onSwitched?: (account: StoredAccount) => void;
  privacyMode?: boolean;
}

function formatCachedBalance(balance?: number, privacyMode?: boolean): string {
  if (privacyMode) return '₹••••';
  if (typeof balance !== 'number' || !Number.isFinite(balance)) return '—';
  const rounded = Math.round(balance * 100) / 100;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AccountSwitcherSheet({
  visible,
  onClose,
  onSwitched,
  privacyMode = false,
}: AccountSwitcherSheetProps) {
  const { isDark, colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { showDialog } = useThemedDialog();
  const styles = useMemo(() => createStyles(isDark, colors), [isDark, colors]);

  const [accounts, setAccounts] = useState<StoredAccount[]>([]);
  const [activeKey, setActiveKey] = useState<string>('');
  const [busyRegNo, setBusyRegNo] = useState<string | null>(null);

  const reloadList = useCallback(() => {
    const saved = getSavedAccounts();
    const active = getActiveAccount();
    setAccounts(saved);
    setActiveKey(active ? (active.regNo || active.internalId).trim() : '');
  }, []);

  useEffect(() => {
    if (visible) {
      reloadList();
    }
  }, [visible, reloadList]);

  const runSwitch = useCallback(
    async (target: StoredAccount, cancelAutoArm: boolean) => {
      const targetKey = (target.regNo || target.internalId).trim();
      setBusyRegNo(targetKey);
      try {
        const res = await switchAccount(targetKey);
        if (!res.ok) {
          showDialog({
            title: 'Cannot Switch Account',
            message: res.error ?? 'Please try again.',
            tone: 'warning',
          });
          return;
        }
        hapticConfirm();
        reloadList();
        onClose();
        onSwitched?.(target);
      } finally {
        setBusyRegNo(null);
      }
    },
    [onClose, onSwitched, reloadList, showDialog],
  );

  const handleSelectAccount = useCallback(
    (target: StoredAccount) => {
      const targetKey = (target.regNo || target.internalId).trim();
      if (targetKey === activeKey) {
        onClose();
        return;
      }

      const safety = canSwitchAccount();
      if (!safety.ok) {
        showDialog({
          title: 'Cannot Switch Right Now',
          message: 'Finish your active checkout before switching accounts.',
          tone: 'warning',
        });
        return;
      }

      void runSwitch(target, true);
    },
    [activeKey, onClose, runSwitch, showDialog],
  );

  const handleRemovePress = useCallback(
    (target: StoredAccount) => {
      const targetKey = (target.regNo || target.internalId).trim();
      const isCurrent = targetKey === activeKey;
      const displayName = formatDisplayName(target.name, '') || target.regNo || 'this account';

      if (isCurrent) {
        const safety = canSwitchAccount();
        if (!safety.ok) {
          showDialog({
            title: 'Cannot Remove Account',
            message: 'Finish your active checkout before removing this account.',
            tone: 'warning',
          });
          return;
        }
      }

      const otherCount = accounts.filter(
        (a) => (a.regNo || a.internalId).trim() !== targetKey,
      ).length;
      const message = isCurrent
        ? otherCount > 0
          ? `Remove ${displayName} (${target.regNo}) from this device? Its local data will be cleared and you'll switch to your next saved account.`
          : `Remove ${displayName} (${target.regNo}) and sign out? Its local data on this device will be cleared.`
        : `Remove ${displayName} (${target.regNo}) from this device? Its local favorites, presets, and cached data will be cleared.`;

      showDialog({
        title: 'Remove Account?',
        message,
        tone: 'danger',
        actions: [
          { label: 'Cancel', variant: 'secondary' },
          {
            label: 'Remove',
            variant: 'danger',
            onPress: () => {
              void (async () => {
                setBusyRegNo(targetKey);
                try {
                  let switchedTo: StoredAccount | null = null;
                  const { nextActiveRegNo } = await removeAccount(targetKey, {
                    onActivated: async (nextAcct) => {
                      switchedTo = nextAcct;
                    },
                  });

                  if (isCurrent) {
                    if (nextActiveRegNo && switchedTo) {
                      const res = await switchAccount(nextActiveRegNo);
                      if (res.ok) {
                        hapticConfirm();
                        reloadList();
                        onClose();
                        onSwitched?.(switchedTo);
                      }
                    } else {
                      const { clearSessionAsync } = await import('../utils/api');
                      await clearSessionAsync();
                      onClose();
                      router.replace('/');
                    }
                  } else {
                    hapticTap();
                    reloadList();
                  }
                } finally {
                  setBusyRegNo(null);
                }
              })();
            },
          },
        ],
      });
    },
    [accounts, activeKey, onClose, onSwitched, reloadList, router, showDialog],
  );

  const handleAddAccount = useCallback(() => {
    hapticTap();
    onClose();
    router.push('/?mode=addAccount');
  }, [onClose, router]);

  return (
    <AnimatedModalShell
      visible={visible}
      onRequestClose={onClose}
      variant="sheet"
      swipeToDismiss
      contentStyle={[
        styles.sheet,
        { paddingBottom: Math.max(insets.bottom, 16) + 12 },
      ]}
    >
      <View style={styles.handle} />

      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Accounts</Text>
          <Text style={styles.subtitle}>
            {accounts.length === 1
              ? '1 saved account on this device'
              : `${accounts.length} saved accounts on this device`}
          </Text>
        </View>
        <ScalePressable
          style={styles.closeBtn}
          onPress={onClose}
          haptic="light"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Close accounts sheet"
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </ScalePressable>
      </View>

      <ScrollView
        style={styles.listScroll}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {accounts.map((acct) => {
          const key = (acct.regNo || acct.internalId).trim();
          const isActive = key === activeKey;
          const name = formatDisplayName(acct.name, '') || acct.regNo || 'Student';
          const isBusy = busyRegNo === key;

          return (
            <View
              key={key}
              style={[
                styles.accountRow,
                isActive && styles.accountRowActive,
                isBusy && { opacity: 0.6 },
              ]}
            >
              <ScalePressable
                style={styles.accountRowMain}
                onPress={() => handleSelectAccount(acct)}
                disabled={busyRegNo !== null}
                haptic="none"
                accessibilityRole="button"
                accessibilityLabel={`${name}${isActive ? ', active account' : ''}`}
              >
                <View style={[styles.avatar, isActive && styles.avatarActive]}>
                  <Text style={styles.avatarText}>
                    {name.charAt(0).toUpperCase()}
                  </Text>
                </View>

                <View style={styles.accountMeta}>
                  <Text style={styles.accountName} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={styles.accountRegNo} numberOfLines={1}>
                    {acct.regNo || acct.internalId}
                  </Text>
                </View>

                <View style={styles.rightMeta}>
                  <Text style={styles.balanceText}>
                    {formatCachedBalance(acct.lastBalance, privacyMode)}
                  </Text>
                  {isActive ? (
                    <View style={styles.activeCheckBadge}>
                      <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
              </ScalePressable>

              <ScalePressable
                style={styles.removeBtn}
                onPress={() => handleRemovePress(acct)}
                disabled={busyRegNo !== null}
                haptic="light"
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${name}`}
              >
                <Ionicons name="close" size={16} color={colors.textMuted} />
              </ScalePressable>
            </View>
          );
        })}
      </ScrollView>

      <ScalePressable
        style={styles.addBtn}
        onPress={handleAddAccount}
        haptic="none"
        accessibilityRole="button"
        accessibilityLabel="Add Account"
      >
        <Ionicons name="add" size={19} color={colors.onAccent} />
        <Text style={styles.addBtnText}>Add Account</Text>
      </ScalePressable>
    </AnimatedModalShell>
  );
}

const createStyles = (isDark: boolean, colors: AppThemeColors) =>
  StyleSheet.create({
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      paddingHorizontal: 18,
      paddingTop: 10,
      maxHeight: '78%',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    handle: {
      alignSelf: 'center',
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      marginBottom: 14,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 14,
      gap: 12,
    },
    title: {
      fontSize: 19,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.3,
    },
    subtitle: {
      fontSize: 12.5,
      color: colors.textSecondary,
      marginTop: 2,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.elevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    listScroll: {
      maxHeight: 320,
    },
    listContent: {
      gap: 8,
      paddingBottom: 14,
    },
    accountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.elevated,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      paddingLeft: 12,
      paddingRight: 6,
      paddingVertical: 10,
    },
    accountRowActive: {
      borderColor: colors.accentBorder,
      backgroundColor: isDark ? colors.elevated : '#FFFFFF',
    },
    accountRowMain: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minWidth: 0,
    },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 13,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    avatarActive: {
      borderWidth: 1.5,
    },
    avatarText: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.accent,
    },
    accountMeta: {
      flex: 1,
      minWidth: 0,
    },
    accountName: {
      fontSize: 14.5,
      fontWeight: '700',
      color: colors.text,
    },
    accountRegNo: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 1,
      fontVariant: ['tabular-nums'],
    },
    rightMeta: {
      alignItems: 'flex-end',
      justifyContent: 'center',
      gap: 5,
      marginRight: 4,
    },
    balanceText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    activeCheckBadge: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: '#10B981',
      alignItems: 'center',
      justifyContent: 'center',
    },
    removeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 2,
    },
    addBtn: {
      height: 48,
      borderRadius: 999,
      backgroundColor: colors.accent,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: 4,
    },
    addBtnText: {
      color: colors.onAccent,
      fontSize: 15,
      fontWeight: '700',
    },
  });
