import React, { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedModalShell } from './AnimatedModalShell';
import { ScalePressable } from './ScalePressable';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { hapticTap } from '../utils/haptics';
import {
  formatApkSize,
  setSkippedUpdateVersion,
  type UpdateCheckResult,
} from '../utils/updateChecker';
import {
  addApkDownloadProgressListener,
  canRequestPackageInstalls,
  downloadAndInstallApk,
  installDownloadedApk,
  openInstallUnknownAppsSettings,
} from '../../modules/quickmess-native';

export interface UpdatePromptModalProps {
  visible: boolean;
  updateResult: UpdateCheckResult | null;
  onClose: () => void;
}

export function UpdatePromptModal({
  visible,
  updateResult,
  onClose,
}: UpdatePromptModalProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadedApkPath, setDownloadedApkPath] = useState<string | null>(null);
  const [needsInstallPerm, setNeedsInstallPerm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isForceUpdate = Boolean(updateResult?.isForceUpdate);
  const latestVersion = updateResult?.latestVersion ?? null;
  const apkSizeLabel = formatApkSize(updateResult?.apkSizeBytes ?? null);

  useEffect(() => {
    if (!visible) {
      setDownloadingApk(false);
      setDownloadProgress(0);
      setErrorMessage(null);
      return;
    }

    const sub = addApkDownloadProgressListener((ev) => {
      if (typeof ev?.progress === 'number' && Number.isFinite(ev.progress)) {
        setDownloadProgress(Math.max(0, Math.min(1, ev.progress)));
      }
    });
    return () => {
      sub?.remove();
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !needsInstallPerm || !downloadedApkPath) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void canRequestPackageInstalls().then((allowed) => {
          if (allowed) {
            setNeedsInstallPerm(false);
            void installDownloadedApk(downloadedApkPath);
          }
        });
      }
    });
    return () => sub.remove();
  }, [visible, needsInstallPerm, downloadedApkPath]);

  if (!updateResult) return null;

  const handlePrimaryPress = async () => {
    if (downloadingApk) return;
    hapticTap();
    setErrorMessage(null);

    if (needsInstallPerm && downloadedApkPath) {
      const res = await installDownloadedApk(downloadedApkPath);
      if (res.status === 'needs_permission') {
        setNeedsInstallPerm(true);
        void openInstallUnknownAppsSettings();
      } else if (res.status === 'error') {
        setErrorMessage(res.message || 'Could not launch APK installer.');
      } else {
        setNeedsInstallPerm(false);
      }
      return;
    }

    if (!updateResult.apkDownloadUrl) {
      if (updateResult.releaseUrl) {
        Linking.openURL(updateResult.releaseUrl).catch(() => {});
      }
      if (!isForceUpdate) {
        onClose();
      }
      return;
    }

    setDownloadingApk(true);
    setDownloadProgress(0);
    setNeedsInstallPerm(false);

    try {
      const fileName =
        updateResult.apkName || `QuickMess-v${latestVersion || 'latest'}.apk`;
      const res = await downloadAndInstallApk(updateResult.apkDownloadUrl, fileName);
      if (res.filePath) {
        setDownloadedApkPath(res.filePath);
      }
      if (res.status === 'needs_permission') {
        setNeedsInstallPerm(true);
        setErrorMessage(
          'Allow "Install unknown apps" for QuickMess in Settings to complete installation.',
        );
      } else if (res.status === 'error') {
        setErrorMessage(res.message || 'Could not download or install the APK.');
      }
    } finally {
      setDownloadingApk(false);
    }
  };

  const handleSkipVersion = async () => {
    if (isForceUpdate || downloadingApk) return;
    hapticTap();
    if (latestVersion) {
      await setSkippedUpdateVersion(latestVersion);
    }
    onClose();
  };

  const handleLater = () => {
    if (isForceUpdate || downloadingApk) return;
    hapticTap();
    onClose();
  };

  const primaryLabel = needsInstallPerm
    ? 'Allow & Install APK'
    : 'Update Now';

  return (
    <AnimatedModalShell
      visible={visible}
      onRequestClose={onClose}
      variant="center"
      dismissible={!isForceUpdate && !downloadingApk}
      swipeToDismiss={false}
    >
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.iconBadge}>
            <Ionicons name="sparkles-outline" size={20} color={colors.accent} />
          </View>
          <View style={styles.badgeRow}>
            {latestVersion ? (
              <View style={styles.versionBadge}>
                <Text style={styles.versionBadgeText}>v{latestVersion}</Text>
              </View>
            ) : null}
            {apkSizeLabel ? (
              <View style={styles.sizeBadge}>
                <Text style={styles.sizeBadgeText}>{apkSizeLabel}</Text>
              </View>
            ) : null}
            {isForceUpdate ? (
              <View style={styles.requiredBadge}>
                <Text style={styles.requiredBadgeText}>Required</Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={styles.title}>
          {isForceUpdate ? 'Update Required' : 'Update Available'}
        </Text>
        <Text style={styles.subtitle}>
          QuickMess {latestVersion ? `v${latestVersion}` : 'new version'} is ready
          {updateResult.currentVersion ? ` (current: v${updateResult.currentVersion})` : ''}.
        </Text>

        {updateResult.releaseNotes ? (
          <ScrollView
            style={styles.notesScroll}
            contentContainerStyle={styles.notesContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.notesText}>{updateResult.releaseNotes}</Text>
          </ScrollView>
        ) : null}

        {errorMessage ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle-outline" size={16} color="#EF4444" />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {downloadingApk ? (
          <View style={styles.progressWrap}>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.round(downloadProgress * 100)}%` },
                ]}
              />
            </View>
            <Text style={styles.progressLabel}>
              Downloading APK… {Math.round(downloadProgress * 100)}%
            </Text>
          </View>
        ) : (
          <View style={styles.actionsWrap}>
            <ScalePressable
              haptic="none"
              style={styles.primaryBtn}
              onPress={() => void handlePrimaryPress()}
            >
              <Ionicons
                name={
                  needsInstallPerm
                    ? 'shield-checkmark-outline'
                    : updateResult.apkDownloadUrl
                      ? 'download-outline'
                      : 'open-outline'
                }
                size={18}
                color={colors.bg}
              />
              <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
            </ScalePressable>

            {!isForceUpdate ? (
              <View style={styles.secondaryRow}>
                <ScalePressable
                  haptic="none"
                  style={styles.secondaryBtn}
                  onPress={handleLater}
                >
                  <Text style={styles.secondaryBtnText}>Later</Text>
                </ScalePressable>
                <ScalePressable
                  haptic="none"
                  style={styles.secondaryBtn}
                  onPress={() => void handleSkipVersion()}
                >
                  <Text style={styles.skipBtnText}>Skip this version</Text>
                </ScalePressable>
              </View>
            ) : null}
          </View>
        )}
      </View>
    </AnimatedModalShell>
  );
}

const createStyles = (colors: AppThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      gap: 12,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    iconBadge: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
    },
    versionBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    versionBadgeText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.accent,
    },
    sizeBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    sizeBadgeText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    requiredBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: 'rgba(239, 68, 68, 0.14)',
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.35)',
    },
    requiredBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: '#EF4444',
    },
    title: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: -0.3,
    },
    subtitle: {
      fontSize: 13.5,
      lineHeight: 19,
      color: colors.textSecondary,
    },
    notesScroll: {
      maxHeight: 140,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    notesContent: {
      padding: 12,
    },
    notesText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.text,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: 'rgba(239, 68, 68, 0.12)',
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.3)',
    },
    errorText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 17,
      color: '#EF4444',
      fontWeight: '500',
    },
    progressWrap: {
      gap: 8,
      paddingTop: 4,
    },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: colors.border,
    },
    progressFill: {
      height: '100%',
      backgroundColor: colors.text,
      borderRadius: 999,
    },
    progressLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.textSecondary,
      textAlign: 'center',
    },
    actionsWrap: {
      gap: 10,
      paddingTop: 4,
    },
    primaryBtn: {
      height: 46,
      borderRadius: 14,
      backgroundColor: colors.text,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.bg,
    },
    secondaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    secondaryBtn: {
      flex: 1,
      height: 40,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    skipBtnText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textMuted,
    },
  });
