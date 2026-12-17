import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  InteractionManager,
  Linking,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Stack, useFocusEffect, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import CustomSwitch from '../components/CustomSwitch';
import { AnimatedModalShell } from '../components/AnimatedModalShell';
import { AccountSwitcherSheet } from '../components/AccountSwitcherSheet';
import { ReportIssueModal } from '../components/ReportIssueModal';
import { useThemedDialog } from '../components/ThemedDialogProvider';
import { demoStore, useDemoMode } from '../stores/demoStore';
import {
  ACCENT_PRESETS,
  SUPPORTS_MATERIAL_YOU,
  useAppTheme,
  type AccentMode,
  type AppThemeColors,
  type ThemeMode,
} from '../utils/ThemeContext';
import {
  getBrightnessPref,
  getSession,
  registerAccountSwitchListener,
  setBrightnessPref,
} from '../utils/api';
import {
  checkForUpdates,
  CURRENT_APP_VERSION,
  formatApkSize,
  GITHUB_REPO,
  type UpdateCheckResult,
} from '../utils/updateChecker';
import { exportBackupJson, validateAndRestoreBackup } from '../utils/backup';
import { buildDiagnosticReport } from '../utils/diagnostics';
import { HapticIntensitySlider } from '../components/HapticIntensitySlider';
import {
  DEFAULT_HAPTICS_INTENSITY,
  getHapticsEnabledPref,
  getHapticsIntensityPref,
  hapticTap,
  hapticToggleOn,
  setHapticsEnabledPref,
  setHapticsIntensityPref,
} from '../utils/haptics';
import {
  useReduceMotionControl,
  useVisualEffectsControl,
  type VisualEffectsMode,
} from '../utils/motionPrefs';
import {
  addCustomFilterChip,
  DEFAULT_CUSTOM_FILTERS,
  deleteCustomFilterChip,
  loadCustomFilters,
  loadDiscoveredCategories,
  resetCustomFiltersCache,
  toggleCustomFilterEnabled,
  type CustomFilterChip,
} from '../utils/customFilters';
import { toDisplayTitleCase } from '../utils/displayFormat';
import { ScalePressable } from '../components/ScalePressable';
import {
  getAllowanceEndDayPref,
  getNicknamePref,
  invalidateAndReloadPrefs,
  setNicknamePref,
} from '../utils/prefs';
import {
  addApkDownloadProgressListener,
  canRequestPackageInstalls,
  downloadAndInstallApk,
  installDownloadedApk,
  openInstallUnknownAppsSettings,
} from '../../modules/quickmess-native';

type SettingsSubPage = 'appearance' | 'filters' | 'updates' | null;

const SUBPAGE_TITLES: Record<Exclude<SettingsSubPage, null>, string> = {
  appearance: 'Appearance & Display',
  filters: 'Home Filter Chips',
  updates: 'Backup & Updates',
};

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
}> = [
  { id: 'system', label: 'System', icon: 'phone-portrait-outline' },
  { id: 'light', label: 'Light', icon: 'sunny-outline' },
  { id: 'dark', label: 'Dark', icon: 'moon-outline' },
];

export default function SettingsScreen() {
  const {
    isDark,
    amoledDark,
    themeMode,
    accentMode,
    colors,
    setThemeMode,
    setAmoledDark,
    setAccentMode,
  } = useAppTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const { showDialog } = useThemedDialog();
  const navigation = useNavigation();
  const { width: screenWidth } = useWindowDimensions();
  const demoMode = useDemoMode();

  const [subPage, setSubPage] = useState<SettingsSubPage>(null);
  const [renderedSubPage, setRenderedSubPage] = useState<SettingsSubPage>(null);
  const [heroSize, setHeroSize] = useState({ w: 0, h: 0 });
  const [accountSheetVisible, setAccountSheetVisible] = useState(false);
  const [accountTick, setAccountTick] = useState(0);
  const [accountToastText, setAccountToastText] = useState<string | null>(null);
  const accountToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transitionProgress = useSharedValue(0);
  const animSeqRef = useRef(0);
  const openSubPageRafRef = useRef<number | null>(null);
  const [nickname, setNickname] = useState('');
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [autoBrightness, setAutoBrightness] = useState(false);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [hapticsIntensity, setHapticsIntensity] = useState(DEFAULT_HAPTICS_INTENSITY);
  const [reduceMotion, setReduceMotion] = useReduceMotionControl();
  const [visualEffects, setVisualEffects] = useVisualEffectsControl();

  // Backup & Updates state
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [downloadedApkPath, setDownloadedApkPath] = useState<string | null>(null);
  const [needsInstallPerm, setNeedsInstallPerm] = useState(false);

  const [showBackupModal, setShowBackupModal] = useState(false);
  const [restoreJsonInput, setRestoreJsonInput] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [sharingDiag, setSharingDiag] = useState(false);
  const [reportIssueVisible, setReportIssueVisible] = useState(false);

  // Home Filter Chips state
  const [customFilters, setCustomFilters] = useState<CustomFilterChip[]>(() => [
    ...DEFAULT_CUSTOM_FILTERS,
  ]);
  const [discoveredCategories, setDiscoveredCategories] = useState<string[]>([]);
  const [showAddChipModal, setShowAddChipModal] = useState(false);
  const [chipLabelDraft, setChipLabelDraft] = useState('');
  const [chipKeywordsDraft, setChipKeywordsDraft] = useState('');
  const [chipSelectedCategories, setChipSelectedCategories] = useState<string[]>([]);

  useFocusEffect(
    useCallback(() => {
      const task = InteractionManager.runAfterInteractions(() => {
        void getNicknamePref().then((nick) => setNickname(nick));
        void getBrightnessPref().then((pref) => setAutoBrightness(pref));
        void getHapticsEnabledPref().then((pref) => setHapticsEnabled(pref));
        void getHapticsIntensityPref().then((val) => setHapticsIntensity(val));
        void loadCustomFilters().then(setCustomFilters);
        void loadDiscoveredCategories().then(setDiscoveredCategories);
      });
      return () => task.cancel();
    }, []),
  );

  const finishCloseSubPage = useCallback((seq: number) => {
    if (seq !== animSeqRef.current) return;
    setRenderedSubPage(null);
  }, []);

  const openSubPage = useCallback(
    (target: Exclude<SettingsSubPage, null>) => {
      const seq = ++animSeqRef.current;
      if (openSubPageRafRef.current !== null) {
        cancelAnimationFrame(openSubPageRafRef.current);
        openSubPageRafRef.current = null;
      }
      setSubPage(target);
      setRenderedSubPage(target);
      cancelAnimation(transitionProgress);
      const startOpen = () => {
        if (seq !== animSeqRef.current) return;
        transitionProgress.value = withTiming(1, {
          duration: reduceMotion ? 110 : 280,
          easing: Easing.bezier(0.22, 1, 0.36, 1),
        });
      };
      if (reduceMotion) {
        startOpen();
      } else {
        // Give React one frame to mount the sub-page ScrollView before kicking off the slide.
        openSubPageRafRef.current = requestAnimationFrame(() => {
          openSubPageRafRef.current = null;
          startOpen();
        });
      }
    },
    [reduceMotion, transitionProgress],
  );

  const closeSubPage = useCallback(() => {
    const seq = ++animSeqRef.current;
    if (openSubPageRafRef.current !== null) {
      cancelAnimationFrame(openSubPageRafRef.current);
      openSubPageRafRef.current = null;
    }
    setSubPage(null);
    cancelAnimation(transitionProgress);
    if (transitionProgress.value <= 0.001) {
      finishCloseSubPage(seq);
      return;
    }
    transitionProgress.value = withTiming(
      0,
      {
        duration: reduceMotion ? 90 : 260,
        easing: Easing.bezier(0.32, 0, 0.24, 1),
      },
      (finished) => {
        if (finished) {
          runOnJS(finishCloseSubPage)(seq);
        }
      },
    );
  }, [finishCloseSubPage, reduceMotion, transitionProgress]);

  useEffect(() => {
    return () => {
      if (openSubPageRafRef.current !== null) {
        cancelAnimationFrame(openSubPageRafRef.current);
        openSubPageRafRef.current = null;
      }
    };
  }, []);

  const hubAnimStyle = useAnimatedStyle(() => {
    const p = transitionProgress.value;
    if (reduceMotion) {
      return {
        opacity: 1 - p * 0.15,
        transform: [{ translateX: 0 }],
      };
    }
    return {
      transform: [{ translateX: -0.2 * screenWidth * p }],
    };
  }, [reduceMotion, screenWidth]);

  const hubDimOverlayStyle = useAnimatedStyle(() => ({
    opacity: transitionProgress.value * (isDark ? 0.34 : 0.16),
  }));

  const subPageAnimStyle = useAnimatedStyle(() => {
    const p = transitionProgress.value;
    if (reduceMotion) {
      return {
        opacity: p,
        transform: [{ translateX: 0 }],
      };
    }
    return {
      opacity: 1,
      transform: [{ translateX: (1 - p) * screenWidth }],
    };
  }, [reduceMotion, screenWidth]);

  // Hardware back button returns from sub-page to Hub
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (subPage !== null) {
          closeSubPage();
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [closeSubPage, subPage]),
  );

  // Listen for APK download progress events
  useEffect(() => {
    const sub = addApkDownloadProgressListener((ev) => {
      if (ev.progress >= 0) {
        setDownloadProgress(Math.max(0, Math.min(1, ev.progress)));
      }
    });
    return () => {
      sub?.remove();
    };
  }, []);

  // Re-check unknown-app install permission when returning from Android settings
  useEffect(() => {
    if (!needsInstallPerm || !downloadedApkPath) return undefined;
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
  }, [downloadedApkPath, needsInstallPerm]);

  const handleToggleCustomFilter = async (chipId: string) => {
    hapticTap();
    const updated = await toggleCustomFilterEnabled(customFilters, chipId);
    setCustomFilters(updated);
  };

  const handleDeleteCustomFilter = (chip: CustomFilterChip) => {
    hapticTap();
    showDialog({
      title: 'Delete Filter Chip',
      message: `Remove "${chip.label}" from Home filter chips?`,
      tone: 'danger',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        {
          label: 'Delete',
          variant: 'danger',
          onPress: () => {
            void deleteCustomFilterChip(customFilters, chip.id).then(setCustomFilters);
          },
        },
      ],
    });
  };

  const handleToggleDraftCategory = (cat: string) => {
    hapticTap();
    setChipSelectedCategories((prev) =>
      prev.some((c) => c.toLowerCase() === cat.toLowerCase())
        ? prev.filter((c) => c.toLowerCase() !== cat.toLowerCase())
        : [...prev, cat],
    );
  };

  const handleSaveNewChip = async () => {
    const label = chipLabelDraft.trim();
    const keywords = chipKeywordsDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!label) {
      showDialog({
        title: 'Chip Name Required',
        message: 'Enter a short name like "Tea & Coffee".',
        tone: 'warning',
      });
      return;
    }
    if (keywords.length === 0 && chipSelectedCategories.length === 0) {
      showDialog({
        title: 'Add Matching Rules',
        message: 'Add at least one keyword or pick a category so this chip knows what to match.',
        tone: 'warning',
      });
      return;
    }
    hapticTap();
    const updated = await addCustomFilterChip(customFilters, {
      label,
      keywords,
      categories: chipSelectedCategories,
    });
    setCustomFilters(updated);
    setChipLabelDraft('');
    setChipKeywordsDraft('');
    setChipSelectedCategories([]);
    setShowAddChipModal(false);
  };

  const formatChipMeta = (chip: CustomFilterChip): string => {
    const parts: string[] = [];
    if (chip.categories.length > 0) {
      parts.push(`Categories: ${chip.categories.map((c) => toDisplayTitleCase(c)).join(', ')}`);
    }
    if (chip.keywords.length > 0) {
      const preview = chip.keywords.slice(0, 4).join(', ');
      parts.push(
        chip.keywords.length > 4
          ? `Keywords: ${preview} +${chip.keywords.length - 4}`
          : `Keywords: ${preview}`,
      );
    }
    return parts.join(' • ') || 'No matching rules';
  };

  const handleToggleBrightness = async (next: boolean) => {
    setAutoBrightness(next);
    await setBrightnessPref(next);
  };

  const handleToggleHaptics = async (next: boolean) => {
    setHapticsEnabled(next);
    await setHapticsEnabledPref(next);
    if (next) hapticToggleOn();
  };

  const handleSaveNickname = async () => {
    const clean = nicknameDraft.trim();
    setNickname(clean);
    await setNicknamePref(clean);
    setShowNicknameModal(false);
  };

  const handleCheckForUpdates = async () => {
    if (checkingUpdate) return;
    hapticTap();
    setCheckingUpdate(true);
    try {
      const result = await checkForUpdates();
      setUpdateResult(result);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadAndInstall = async () => {
    if (!updateResult || downloadingApk) return;
    if (!updateResult.apkDownloadUrl) {
      if (updateResult.releaseUrl) {
        Linking.openURL(updateResult.releaseUrl).catch(() => {});
      }
      return;
    }

    hapticTap();
    setDownloadingApk(true);
    setDownloadProgress(0);
    setNeedsInstallPerm(false);

    try {
      const fileName = updateResult.apkName || `QuickMess-v${updateResult.latestVersion || 'latest'}.apk`;
      const res = await downloadAndInstallApk(updateResult.apkDownloadUrl, fileName);
      if (res.filePath) {
        setDownloadedApkPath(res.filePath);
      }
      if (res.status === 'needs_permission') {
        setNeedsInstallPerm(true);
        showDialog({
          title: 'Allow App Installs',
          message:
            'Android requires "Install unknown apps" permission for QuickMess to launch the APK installer. Open Settings to enable it now?',
          tone: 'info',
          actions: [
            { label: 'Later', variant: 'secondary' },
            {
              label: 'Open Settings',
              variant: 'primary',
              onPress: () => {
                void openInstallUnknownAppsSettings();
              },
            },
          ],
        });
      } else if (res.status === 'error') {
        showDialog({
          title: 'Update Failed',
          message: res.message || 'Could not download or install the APK.',
          tone: 'danger',
        });
      }
    } finally {
      setDownloadingApk(false);
    }
  };

  const handleRetryInstallDownloaded = async () => {
    if (!downloadedApkPath) return;
    hapticTap();
    const res = await installDownloadedApk(downloadedApkPath);
    if (res.status === 'needs_permission') {
      setNeedsInstallPerm(true);
      void openInstallUnknownAppsSettings();
    } else if (res.status === 'error') {
      showDialog({
        title: 'Install Failed',
        message: res.message || 'Could not launch APK installer.',
        tone: 'danger',
      });
    } else {
      setNeedsInstallPerm(false);
    }
  };

  const handleExportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const json = await exportBackupJson();
      await Share.share({
        title: 'QuickMess Backup (No Credentials)',
        message: json,
      });
    } catch {
      showDialog({
        title: 'Export Failed',
        message: 'Could not export backup JSON.',
        tone: 'danger',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleShareDiagnosticReport = async () => {
    if (sharingDiag) return;
    hapticTap();
    setSharingDiag(true);
    try {
      const report = await buildDiagnosticReport();
      await Share.share({
        title: 'QuickMess Diagnostic Report',
        message: report,
      });
    } catch {
      showDialog({
        title: 'Report Failed',
        message: 'Could not generate or share diagnostic report.',
        tone: 'danger',
      });
    } finally {
      setSharingDiag(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const res = await validateAndRestoreBackup(restoreJsonInput);
      if (!res.ok) {
        showDialog({
          title: 'Invalid Backup',
          message: res.error,
          tone: 'danger',
        });
        return;
      }
      await invalidateAndReloadPrefs();
      resetCustomFiltersCache();
      const [refreshedNick, , refreshedFilters] = await Promise.all([
        getNicknamePref(),
        getAllowanceEndDayPref(),
        loadCustomFilters(),
      ]);
      setNickname(refreshedNick);
      setCustomFilters(refreshedFilters);
      setRestoreJsonInput('');
      setShowBackupModal(false);
      showDialog({
        title: 'Backup Restored',
        message:
          res.restoredKeys.length > 0
            ? `Restored ${res.restoredKeys.length} preference group(s). Your login session was not modified.`
            : 'Backup was valid and contained no preference entries.',
        tone: 'success',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  useEffect(() => {
    const unsub = registerAccountSwitchListener(() => {
      setAccountTick((t) => t + 1);
      void getNicknamePref().then(setNickname).catch(() => {});
      void loadCustomFilters().then(setCustomFilters).catch(() => {});
    });
    return () => {
      unsub();
      if (accountToastTimerRef.current) {
        clearTimeout(accountToastTimerRef.current);
      }
    };
  }, []);

  const showAccountToast = useCallback((text: string) => {
    setAccountToastText(text);
    if (accountToastTimerRef.current) {
      clearTimeout(accountToastTimerRef.current);
    }
    accountToastTimerRef.current = setTimeout(() => {
      setAccountToastText(null);
      accountToastTimerRef.current = null;
    }, 2200);
  }, []);

  const displaySessionName = getSession().name || 'Student';
  const activeRegNo = getSession().regNo || '';
  const firstSessionName = displaySessionName.split(/\s+/)[0] || 'Student';
  const effectiveDisplayName = nickname || firstSessionName;
  void accountTick;
  const activeAccentLabel =
    accentMode === 'system'
      ? SUPPORTS_MATERIAL_YOU
        ? 'Phone'
        : 'Orange'
      : ACCENT_PRESETS.find((p) => p.id === accentMode)?.label ?? 'Orange';
  const themeSummaryLabel =
    themeMode === 'light' ? 'Light' : amoledDark ? 'AMOLED' : 'Dark';
  const activeFilterCount = customFilters.filter((c) => c.enabled).length;

  return (
    <>
      <Stack.Screen
        options={{
          title: subPage ? SUBPAGE_TITLES[subPage] : 'Settings',
          headerLeft: () => (
            <ScalePressable
              haptic="none"
              onPress={() => {
                hapticTap();
                if (subPage !== null) {
                  closeSubPage();
                } else {
                  navigation.goBack();
                }
              }}
              style={{ padding: 8, marginLeft: Platform.OS === 'web' ? 0 : -8, marginRight: 16 }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel={subPage ? 'Back to Settings Hub' : 'Go back'}
            >
              <Ionicons name="arrow-back" size={22} color={colors.text} />
            </ScalePressable>
          ),
        }}
      />

      <View style={styles.container}>
        <Animated.View
          style={[StyleSheet.absoluteFill, hubAnimStyle]}
          pointerEvents={subPage === null ? 'auto' : 'none'}
        >
          <ScrollView style={styles.container} contentContainerStyle={styles.content}>
            {/* Style A: Elevated Gradient-Bordered Profile Hero Card */}
            <View
              style={styles.hubProfileCard}
              onLayout={(ev) => {
                const { width, height } = ev.nativeEvent.layout;
                if (Math.abs(width - heroSize.w) > 0.5 || Math.abs(height - heroSize.h) > 0.5) {
                  setHeroSize({ w: width, h: height });
                }
              }}
            >
              {heroSize.w > 0 && heroSize.h > 0 && (
                <View style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Svg width={heroSize.w} height={heroSize.h} viewBox={`0 0 ${heroSize.w} ${heroSize.h}`}>
                    <Defs>
                      <LinearGradient id="heroBorderGrad" x1="0" y1="0" x2="1" y2="1">
                        <Stop offset="0%" stopColor={colors.accentFallbackHex} stopOpacity={isDark ? '0.56' : '0.40'} />
                        <Stop offset="50%" stopColor={colors.accent} stopOpacity={isDark ? '0.26' : '0.18'} />
                        <Stop offset="100%" stopColor={colors.accentFallbackHex} stopOpacity={isDark ? '0.48' : '0.32'} />
                      </LinearGradient>
                    </Defs>
                    <Rect
                      x={0.75}
                      y={0.75}
                      width={heroSize.w - 1.5}
                      height={heroSize.h - 1.5}
                      rx={19}
                      ry={19}
                      fill={colors.surface}
                      stroke="url(#heroBorderGrad)"
                      strokeWidth={1.3}
                    />
                  </Svg>
                </View>
              )}

              <View style={styles.avatarBox}>
                <Text style={styles.avatarText}>
                  {effectiveDisplayName.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.hubProfileInfo}>
                <View style={styles.hubProfileTopRow}>
                  <Text style={styles.hubProfileName} numberOfLines={1}>
                    {effectiveDisplayName}
                  </Text>
                  <ScalePressable
                    style={styles.switchAccountPill}
                    onPress={() => {
                      hapticTap();
                      setAccountSheetVisible(true);
                    }}
                    haptic="none"
                    accessibilityRole="button"
                    accessibilityLabel="Switch account"
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Ionicons name="swap-horizontal" size={13} color={colors.accent} />
                    <Text style={styles.switchAccountPillText}>Switch</Text>
                  </ScalePressable>
                  <Text style={styles.hubVersionBadge}>v{CURRENT_APP_VERSION}</Text>
                </View>
                <Text style={styles.hubProfileSub} numberOfLines={1}>
                  {activeRegNo
                    ? `${activeRegNo}${nickname ? ` · ${firstSessionName}` : ''}`
                    : nickname
                      ? `ID: ${firstSessionName}`
                      : `Using ID name (${firstSessionName})`}
                </Text>
              </View>
            </View>

            {/* Hub Navigation Rows */}
            <Text style={styles.sectionHeader}>Preferences</Text>
            <View style={styles.card}>
              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => {
                  hapticTap();
                  openSubPage('appearance');
                }}
              >
                <View style={[styles.rowIconBox, styles.badgeIndigo]}>
                  <Ionicons name="color-palette-outline" size={18} color={isDark ? '#818CF8' : '#4F46E5'} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Appearance &amp; Display</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {effectiveDisplayName} • {themeSummaryLabel} • {activeAccentLabel}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>

              <View style={styles.divider} />

              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => {
                  hapticTap();
                  openSubPage('filters');
                }}
              >
                <View style={[styles.rowIconBox, styles.badgeEmerald]}>
                  <Ionicons name="funnel-outline" size={18} color={isDark ? '#34D399' : '#059669'} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Home Filter Chips</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {activeFilterCount} active ({customFilters.map((c) => c.label).join(', ')})
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>

              <View style={styles.divider} />

              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => {
                  hapticTap();
                  openSubPage('updates');
                }}
              >
                <View style={[styles.rowIconBox, styles.badgeViolet]}>
                  <Ionicons name="cloud-download-outline" size={18} color={isDark ? '#A78BFA' : '#7C3AED'} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Backup &amp; Updates</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {updateResult?.status === 'update-available'
                      ? `Update v${updateResult.latestVersion} available`
                      : `Backup & Restore • v${CURRENT_APP_VERSION}`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>
            </View>

            <Text style={styles.sectionHeader}>Diagnostics</Text>
            <View style={styles.card}>
              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => {
                  hapticTap();
                  setReportIssueVisible(true);
                }}
                accessibilityLabel="Report crash or lag"
              >
                <View style={styles.rowIconBox}>
                  <Ionicons name="speedometer-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Report Crash or Lag</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    Send FPS telemetry &amp; sanitized logs to GitHub Issues
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>

              <View style={styles.divider} />

              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => void handleShareDiagnosticReport()}
                disabled={sharingDiag}
                accessibilityLabel="Copy or share diagnostic report"
              >
                <View style={styles.rowIconBox}>
                  {sharingDiag ? (
                    <ActivityIndicator size="small" color={colors.accent} />
                  ) : (
                    <Ionicons name="bug-outline" size={18} color={colors.textSecondary} />
                  )}
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Copy / Share Diagnostic Report</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    Sanitized device info &amp; recent crash logs (no credentials)
                  </Text>
                </View>
                <Ionicons name="share-outline" size={18} color={colors.textMuted} />
              </ScalePressable>
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerTitle}>QuickMess v{CURRENT_APP_VERSION}</Text>
              <Text style={styles.footerSub}>
                Open-source (MIT License) • Unofficial VIT Chennai Proodle client
              </Text>
              <Text style={styles.footerSub}>
                Encrypted credentials • Zero analytics • Built upon FoodParkCC
              </Text>
            </View>
          </ScrollView>
          {renderedSubPage !== null && (
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: '#000000' },
                hubDimOverlayStyle,
              ]}
            />
          )}
        </Animated.View>

        {renderedSubPage !== null && (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: colors.bg },
              subPageAnimStyle,
            ]}
            pointerEvents={subPage !== null ? 'auto' : 'none'}
          >
            <ScrollView style={styles.container} contentContainerStyle={styles.content}>
              {renderedSubPage === 'appearance' ? (
                <View>
            <Text style={styles.sectionHeader}>Profile &amp; Appearance</Text>
            <View style={styles.card}>
              <ScalePressable
                style={styles.row}
                onPress={() => {
                  setNicknameDraft(nickname);
                  setShowNicknameModal(true);
                }}
              >
                <View style={styles.rowIconBox}>
                  <Ionicons name="person-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Display Nickname</Text>
                  <Text style={styles.rowSub}>
                    {nickname ? nickname : `Using ID name (${firstSessionName})`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>

              <View style={styles.divider} />

              <View style={styles.blockRow}>
                <View style={styles.blockHeader}>
                  <View style={styles.rowIconBox}>
                    <Ionicons
                      name={
                        themeMode === 'system'
                          ? 'phone-portrait-outline'
                          : isDark
                            ? 'moon-outline'
                            : 'sunny-outline'
                      }
                      size={18}
                      color={colors.textSecondary}
                    />
                  </View>
                  <View style={styles.rowTextWrap}>
                    <Text style={styles.rowTitle}>Theme</Text>
                    <Text style={styles.rowSub}>
                      {themeMode === 'system'
                        ? 'Follows device appearance'
                        : themeMode === 'light'
                          ? 'Neutral light theme'
                          : amoledDark
                            ? 'Dark mode with pure black OLED'
                            : 'Neutral charcoal dark theme'}
                    </Text>
                  </View>
                </View>
                <View style={styles.themeSegment}>
                  {THEME_OPTIONS.map((opt) => {
                    const active = themeMode === opt.id;
                    return (
                      <ScalePressable
                        haptic="none"
                        key={opt.id}
                        style={[styles.themeSegmentBtn, active && styles.themeSegmentBtnActive]}
                        onPress={() => {
                          hapticTap();
                          setThemeMode(opt.id);
                        }}
                      >
                        <Text
                          style={[
                            styles.themeSegmentText,
                            active && styles.themeSegmentTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.divider} />

              <View style={[styles.row, themeMode === 'light' && { opacity: 0.48 }]}>
                <View style={styles.rowIconBox}>
                  <Ionicons name="contrast-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>AMOLED Pure Black</Text>
                  <Text style={styles.rowSub}>
                    {themeMode === 'light'
                      ? 'Applies in dark mode'
                      : 'Use true #000000 black surfaces in dark mode'}
                  </Text>
                </View>
                <CustomSwitch
                  value={amoledDark}
                  disabled={themeMode === 'light'}
                  onValueChange={(val) => {
                    setAmoledDark(val);
                  }}
                  isDark={isDark}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowIconBox}>
                  <Ionicons name="accessibility-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Reduce Motion</Text>
                  <Text style={styles.rowSub}>
                    Disables Ferris scroll, Jelly bounce, shimmer &amp; ticket sheen
                  </Text>
                </View>
                <CustomSwitch
                  value={reduceMotion}
                  onValueChange={(val) => {
                    void setReduceMotion(val);
                  }}
                  isDark={isDark}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.blockRow}>
                <View style={styles.blockHeader}>
                  <View style={styles.rowIconBox}>
                    <Ionicons name="sparkles-outline" size={18} color={colors.textSecondary} />
                  </View>
                  <View style={styles.rowTextWrap}>
                    <Text style={styles.rowTitle}>Visual Effects</Text>
                    <Text style={styles.rowSub}>
                      Balanced disables scroll-curve effects and heavy shadows for smoother 120Hz scrolling on mid-range phones.
                    </Text>
                  </View>
                </View>
                <View style={styles.themeSegment}>
                  {(
                    [
                      { id: 'full', label: 'Full' },
                      { id: 'balanced', label: 'Balanced' },
                    ] as const satisfies readonly { id: VisualEffectsMode; label: string }[]
                  ).map((opt) => {
                    const active = visualEffects === opt.id;
                    return (
                      <ScalePressable
                        haptic="none"
                        key={opt.id}
                        style={[styles.themeSegmentBtn, active && styles.themeSegmentBtnActive]}
                        onPress={() => {
                          hapticTap();
                          void setVisualEffects(opt.id);
                        }}
                      >
                        <Text
                          style={[
                            styles.themeSegmentText,
                            active && styles.themeSegmentTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.divider} />

              {/* Wrapped non-clipping Accent Color chips */}
              <View style={styles.blockRow}>
                <View style={styles.blockHeader}>
                  <View style={styles.rowIconBox}>
                    <Ionicons
                      name="color-palette-outline"
                      size={18}
                      color={colors.textSecondary}
                    />
                  </View>
                  <View style={styles.rowTextWrap}>
                    <Text style={styles.rowTitle}>Accent Color</Text>
                    <Text style={styles.rowSub}>
                      {accentMode === 'system'
                        ? SUPPORTS_MATERIAL_YOU
                          ? 'Phone Accent (Material You)'
                          : 'Warm Orange (fallback)'
                        : ACCENT_PRESETS.find((p) => p.id === accentMode)?.label ?? 'Warm Orange'}
                    </Text>
                  </View>
                </View>
                <View style={styles.accentWrap}>
                  {SUPPORTS_MATERIAL_YOU && (
                    <ScalePressable
                      haptic="none"
                      style={[
                        styles.accentChip,
                        accentMode === 'system' && styles.accentChipActive,
                      ]}
                      onPress={() => {
                        hapticTap();
                        setAccentMode('system');
                      }}
                    >
                      <View style={[styles.accentSwatch, { backgroundColor: colors.accent }]}>
                        {accentMode === 'system' && (
                          <Ionicons name="checkmark" size={12} color={colors.onAccent} />
                        )}
                      </View>
                      <Text
                        style={[
                          styles.accentChipLabel,
                          accentMode === 'system' && styles.accentChipLabelActive,
                        ]}
                      >
                        Phone
                      </Text>
                    </ScalePressable>
                  )}
                  {ACCENT_PRESETS.map((preset) => {
                    const active = accentMode === preset.id;
                    const swatchColor = isDark ? preset.darkHex : preset.lightHex;
                    const checkColor = isDark ? preset.onDarkHex : preset.onLightHex;
                    return (
                      <ScalePressable
                        haptic="none"
                        key={preset.id}
                        style={[styles.accentChip, active && styles.accentChipActive]}
                        onPress={() => {
                          hapticTap();
                          setAccentMode(preset.id as AccentMode);
                        }}
                      >
                        <View style={[styles.accentSwatch, { backgroundColor: swatchColor }]}>
                          {active && <Ionicons name="checkmark" size={12} color={checkColor} />}
                        </View>
                        <Text
                          style={[
                            styles.accentChipLabel,
                            active && styles.accentChipLabelActive,
                          ]}
                        >
                          {preset.id === 'orange'
                            ? 'Orange'
                            : preset.id === 'blue'
                              ? 'Blue'
                              : preset.id === 'mono'
                                ? 'Mono'
                                : preset.label}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowIconBox}>
                  <Ionicons name="qr-code-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Smart QR Auto-Brightness</Text>
                  <Text style={styles.rowSub}>Boost screen brightness when viewing QR codes</Text>
                </View>
                <CustomSwitch
                  value={autoBrightness}
                  onValueChange={(val) => void handleToggleBrightness(val)}
                  isDark={isDark}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowIconBox}>
                  <Ionicons name="phone-portrait-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Haptic Feedback</Text>
                  <Text style={styles.rowSub}>Subtle vibration on key taps &amp; actions</Text>
                </View>
                <CustomSwitch
                  value={hapticsEnabled}
                  haptic={false}
                  onValueChange={(val) => void handleToggleHaptics(val)}
                  isDark={isDark}
                />
              </View>

              <View style={styles.divider} />

              <View style={[styles.blockRow, !hapticsEnabled && { opacity: 0.48 }]}>
                <View style={styles.blockHeader}>
                  <View style={styles.rowIconBox}>
                    <Ionicons name="pulse-outline" size={18} color={colors.textSecondary} />
                  </View>
                  <View style={styles.rowTextWrap}>
                    <Text style={styles.rowTitle}>Vibration Intensity</Text>
                    <Text style={styles.rowSub}>
                      {hapticsEnabled
                        ? 'Full LRA headroom across taps & gestures'
                        : 'Enable Haptic Feedback to adjust'}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontWeight: '700',
                      color: hapticsEnabled ? colors.accent : colors.textMuted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`${Math.round(hapticsIntensity * 100)}%`}
                  </Text>
                </View>
                <View style={{ paddingLeft: 48, paddingRight: 4, marginTop: 4 }}>
                  <HapticIntensitySlider
                    value={hapticsIntensity}
                    disabled={!hapticsEnabled}
                    isDark={isDark}
                    onValueChange={setHapticsIntensity}
                    onSlidingComplete={(finalVal) => {
                      void setHapticsIntensityPref(finalVal);
                    }}
                  />
                </View>
              </View>
            </View>
          </View>
        ) : renderedSubPage === 'filters' ? (
          <View>
            <Text style={styles.sectionHeader}>Home Filter Chips</Text>
            <View style={styles.card}>
              {customFilters.map((chip, idx) => {
                const isDefault = chip.id === 'juices';
                return (
                  <React.Fragment key={chip.id}>
                    {idx > 0 && <View style={styles.divider} />}
                    <View style={styles.row}>
                      <View style={styles.rowIconBox}>
                        <Ionicons name="funnel-outline" size={17} color={colors.accent} />
                      </View>
                      <View style={styles.rowTextWrap}>
                        <Text style={styles.rowTitle}>{chip.label}</Text>
                        <Text style={styles.rowSub} numberOfLines={2}>
                          {formatChipMeta(chip)}
                        </Text>
                      </View>
                      {!isDefault && (
                        <ScalePressable
                          haptic="none"
                          style={styles.chipDeleteBtn}
                          onPress={() => handleDeleteCustomFilter(chip)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessibilityLabel={`Delete ${chip.label} filter chip`}
                        >
                          <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
                        </ScalePressable>
                      )}
                      <CustomSwitch
                        value={chip.enabled}
                        onValueChange={() => void handleToggleCustomFilter(chip.id)}
                        isDark={isDark}
                      />
                    </View>
                  </React.Fragment>
                );
              })}

              <View style={styles.divider} />

              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => {
                  hapticTap();
                  setChipLabelDraft('');
                  setChipKeywordsDraft('');
                  setChipSelectedCategories([]);
                  setShowAddChipModal(true);
                }}
                accessibilityLabel="Add custom filter chip"
              >
                <View style={styles.rowIconBox}>
                  <Ionicons name="add" size={19} color={colors.accent} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={[styles.rowTitle, { color: colors.accent }]}>Add Filter Chip</Text>
                  <Text style={styles.rowSub}>Match items by keywords or mess categories</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>
            </View>
          </View>
        ) : (
          <View>
            <Text style={styles.sectionHeader}>Data &amp; Backup</Text>
            <View style={styles.card}>
              <ScalePressable style={styles.row} onPress={() => setShowBackupModal(true)}>
                <View style={styles.rowIconBox}>
                  <Ionicons name="archive-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Backup &amp; Restore</Text>
                  <Text style={styles.rowSub}>
                    Export or import preferences &amp; presets (no credentials)
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </ScalePressable>
            </View>

            <Text style={styles.sectionHeader}>App Updates</Text>
            <View style={styles.card}>
              <ScalePressable
                haptic="none"
                style={styles.row}
                onPress={() => void handleCheckForUpdates()}
                disabled={checkingUpdate || downloadingApk}
              >
                <View style={styles.rowIconBox}>
                  {checkingUpdate ? (
                    <ActivityIndicator size="small" color={colors.accent} />
                  ) : (
                    <Ionicons
                      name="cloud-download-outline"
                      size={18}
                      color={colors.textSecondary}
                    />
                  )}
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Check for Updates</Text>
                  <Text style={styles.rowSub}>
                    GitHub Releases ({GITHUB_REPO})
                  </Text>
                </View>
                <Text style={styles.versionTag}>v{CURRENT_APP_VERSION}</Text>
              </ScalePressable>

              {updateResult && (
                <>
                  <View style={styles.divider} />
                  <View style={styles.updateStatusCard}>
                    <View style={styles.updateStatusHeader}>
                      <Text style={styles.updateStatusTitle}>
                        {updateResult.status === 'update-available'
                          ? `Update Available: v${updateResult.latestVersion}`
                          : updateResult.status === 'up-to-date'
                            ? 'Up to Date'
                            : updateResult.status === 'not-published'
                              ? 'No Releases Yet'
                              : 'Update Check Failed'}
                      </Text>
                      {updateResult.apkSizeBytes ? (
                        <Text style={styles.updateSizePill}>
                          {formatApkSize(updateResult.apkSizeBytes)}
                        </Text>
                      ) : null}
                    </View>

                    <Text style={styles.updateStatusMsg}>{updateResult.message}</Text>

                    {updateResult.releaseNotes ? (
                      <Text style={styles.updateNotes} numberOfLines={6}>
                        {updateResult.releaseNotes}
                      </Text>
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
                    ) : updateResult.status === 'update-available' ? (
                      <View style={styles.updateActionsRow}>
                        {needsInstallPerm && downloadedApkPath ? (
                          <ScalePressable
                            haptic="none"
                            style={[styles.updateBtn, styles.updateBtnPrimary]}
                            onPress={() => void handleRetryInstallDownloaded()}
                          >
                            <Ionicons name="shield-outline" size={16} color={colors.onAccent} />
                            <Text style={styles.updateBtnPrimaryText}>
                              Allow &amp; Install APK
                            </Text>
                          </ScalePressable>
                        ) : (
                          <ScalePressable
                            haptic="none"
                            style={[styles.updateBtn, styles.updateBtnPrimary]}
                            onPress={() => void handleDownloadAndInstall()}
                          >
                            <Ionicons name="download-outline" size={16} color={colors.onAccent} />
                            <Text style={styles.updateBtnPrimaryText}>
                              {updateResult.apkDownloadUrl
                                ? 'Download & Install'
                                : 'Open Release'}
                            </Text>
                          </ScalePressable>
                        )}
                      </View>
                    ) : null}
                  </View>
                </>
              )}
            </View>

            <Text style={styles.sectionHeader}>Developer / Sandbox</Text>
            <View style={styles.card}>
              <View style={styles.row}>
                <View style={styles.rowIconBox}>
                  <Ionicons
                    name="flask-outline"
                    size={18}
                    color={demoMode ? '#F59E0B' : colors.textSecondary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>Demo Mode</Text>
                  <Text style={styles.rowSub}>
                    Simulate open meal slot, ₹1,500 wallet &amp; QR checkout offline
                  </Text>
                </View>
                <CustomSwitch
                  value={demoMode}
                  onValueChange={(next) => {
                    if (next) demoStore.enable();
                    else demoStore.disable();
                  }}
                  isDark={isDark}
                />
              </View>
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerTitle}>QuickMess v{CURRENT_APP_VERSION}</Text>
              <Text style={styles.footerSub}>
                Open-source (MIT License) • Unofficial VIT Chennai Proodle client
              </Text>
              <Text style={styles.footerSub}>
                Encrypted credentials • Zero analytics • Built upon FoodParkCC
              </Text>
            </View>
          </View>
        )}
            </ScrollView>
          </Animated.View>
        )}

        {/* Nickname Editor Modal */}
        <AnimatedModalShell
          visible={showNicknameModal}
          variant="center"
          onRequestClose={() => setShowNicknameModal(false)}
          contentStyle={styles.modalCard}
        >
          <Text style={styles.modalTitle}>Edit Nickname</Text>
          <Text style={styles.modalDesc}>
            Shown on your home greeting instead of your full ID name. Leave blank to use your first
            name.
          </Text>
          <TextInput
            style={styles.input}
            placeholder={firstSessionName}
            placeholderTextColor={colors.textMuted}
            value={nicknameDraft}
            onChangeText={setNicknameDraft}
            maxLength={24}
            autoFocus
          />
          <View style={styles.modalBtnRow}>
            <ScalePressable
              style={[styles.modalBtn, styles.modalBtnSecondary]}
              onPress={() => setShowNicknameModal(false)}
            >
              <Text style={styles.modalBtnSecondaryText}>Cancel</Text>
            </ScalePressable>
            <ScalePressable
              style={[styles.modalBtn, styles.modalBtnPrimary]}
              onPress={() => void handleSaveNickname()}
            >
              <Text style={styles.modalBtnPrimaryText}>Save</Text>
            </ScalePressable>
          </View>
        </AnimatedModalShell>

        {/* Backup & Restore Modal */}
        <AnimatedModalShell
          visible={showBackupModal}
          variant="center"
          onRequestClose={() => setShowBackupModal(false)}
          contentStyle={styles.modalCard}
        >
          <Text style={styles.modalTitle}>Backup &amp; Restore</Text>
          <Text style={styles.modalDesc}>
            Exports only your nickname, presets, leave cutoff date, and learned slot data. Your
            login session and PIN are never included.
          </Text>
          <ScalePressable
            style={[
              styles.modalBtn,
              styles.modalBtnPrimary,
              { width: '100%', flex: 0, marginBottom: 12 },
            ]}
            onPress={() => void handleExportBackup()}
            disabled={backupBusy}
          >
            <Text style={styles.modalBtnPrimaryText}>
              {backupBusy ? 'Working…' : 'Export Backup (Share JSON)'}
            </Text>
          </ScalePressable>
          <TextInput
            style={[styles.input, { height: 110, textAlignVertical: 'top' }]}
            placeholder="Paste backup JSON here to restore..."
            placeholderTextColor={colors.textMuted}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            value={restoreJsonInput}
            onChangeText={setRestoreJsonInput}
          />
          <View style={styles.modalBtnRow}>
            <ScalePressable
              style={[styles.modalBtn, styles.modalBtnSecondary]}
              onPress={() => setShowBackupModal(false)}
            >
              <Text style={styles.modalBtnSecondaryText}>Close</Text>
            </ScalePressable>
            <ScalePressable
              style={[
                styles.modalBtn,
                styles.modalBtnPrimary,
                (!restoreJsonInput.trim() || backupBusy) && styles.disabledBtn,
              ]}
              disabled={backupBusy || !restoreJsonInput.trim()}
              onPress={() => void handleRestoreBackup()}
            >
              <Text style={styles.modalBtnPrimaryText}>Restore</Text>
            </ScalePressable>
          </View>
        </AnimatedModalShell>

        {/* Add Custom Filter Chip Modal */}
        <AnimatedModalShell
          visible={showAddChipModal}
          variant="center"
          onRequestClose={() => setShowAddChipModal(false)}
          contentStyle={styles.modalCard}
        >
          <Text style={styles.modalTitle}>Add Filter Chip</Text>
          <Text style={styles.modalDesc}>
            Create a smart tap-to-toggle chip for the Home filter bar.
          </Text>

          <Text style={styles.chipFieldLabel}>Chip Name</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Tea & Coffee"
            placeholderTextColor={colors.textMuted}
            value={chipLabelDraft}
            onChangeText={setChipLabelDraft}
            maxLength={28}
          />

          <Text style={[styles.chipFieldLabel, { marginTop: 12 }]}>
            Keywords (comma-separated)
          </Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. tea, coffee, chai"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            value={chipKeywordsDraft}
            onChangeText={setChipKeywordsDraft}
          />

          {discoveredCategories.length > 0 && (
            <View style={{ marginTop: 12 }}>
              <Text style={styles.chipFieldLabel}>Quick-Pick Categories (optional)</Text>
              <View style={styles.catPickWrap}>
                {discoveredCategories.map((cat) => {
                  const selected = chipSelectedCategories.some(
                    (c) => c.toLowerCase() === cat.toLowerCase(),
                  );
                  return (
                    <ScalePressable
                      haptic="none"
                      key={cat}
                      style={[styles.catPickPill, selected && styles.catPickPillActive]}
                      onPress={() => handleToggleDraftCategory(cat)}
                    >
                      <Text
                        style={[styles.catPickText, selected && styles.catPickTextActive]}
                      >
                        {toDisplayTitleCase(cat)}
                      </Text>
                    </ScalePressable>
                  );
                })}
              </View>
            </View>
          )}

          <View style={styles.modalBtnRow}>
            <ScalePressable
              style={[styles.modalBtn, styles.modalBtnSecondary]}
              onPress={() => setShowAddChipModal(false)}
            >
              <Text style={styles.modalBtnSecondaryText}>Cancel</Text>
            </ScalePressable>
            <ScalePressable
              style={[styles.modalBtn, styles.modalBtnPrimary]}
              onPress={() => void handleSaveNewChip()}
            >
              <Text style={styles.modalBtnPrimaryText}>Save Chip</Text>
            </ScalePressable>
          </View>
        </AnimatedModalShell>

        <AccountSwitcherSheet
          visible={accountSheetVisible}
          onClose={() => setAccountSheetVisible(false)}
          onSwitched={(acct) => {
            const label = acct.name?.trim().split(/\s+/)[0] || acct.regNo || 'account';
            showAccountToast(`Switched to ${label}`);
          }}
        />

        <ReportIssueModal
          visible={reportIssueVisible}
          mode="sluggish"
          onClose={() => setReportIssueVisible(false)}
        />

        {accountToastText ? (
          <View pointerEvents="none" style={styles.accountToastWrap}>
            <View style={styles.accountToastPill}>
              <Ionicons name="checkmark-circle" size={15} color="#10B981" />
              <Text style={styles.accountToastText}>{accountToastText}</Text>
            </View>
          </View>
        ) : null}
      </View>
    </>
  );
}

const createStyles = (colors: AppThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    content: {
      padding: 16,
      paddingBottom: 36,
    },
    hubProfileCard: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 16,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginBottom: 8,
      overflow: 'hidden',
    },
    avatarBox: {
      width: 50,
      height: 50,
      borderRadius: 16,
      backgroundColor: colors.accentSoft,
      borderWidth: 1.5,
      borderColor: colors.accentBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.35,
      shadowRadius: 10,
      elevation: 4,
    },
    avatarText: {
      fontSize: 20,
      fontWeight: '800',
      color: colors.accent,
    },
    hubProfileInfo: {
      flex: 1,
      minWidth: 0,
    },
    hubProfileTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    hubProfileName: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.text,
      flex: 1,
    },
    hubVersionBadge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textSecondary,
      backgroundColor: colors.elevated,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    switchAccountPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    switchAccountPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.accent,
    },
    accountToastWrap: {
      position: 'absolute',
      bottom: 24,
      left: 0,
      right: 0,
      alignItems: 'center',
      zIndex: 250,
    },
    accountToastPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      elevation: 10,
    },
    accountToastText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    hubProfileSub: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 1,
    },
    healthPillsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 8,
    },
    healthPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    healthPillOk: {
      backgroundColor: 'rgba(34, 197, 94, 0.14)',
    },
    healthPillWarn: {
      backgroundColor: 'rgba(245, 158, 11, 0.14)',
    },
    healthDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    healthPillText: {
      fontSize: 11,
      fontWeight: '700',
    },
    sectionHeader: {
      fontSize: 12,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      color: colors.textSecondary,
      marginTop: 12,
      marginBottom: 8,
      marginLeft: 4,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: 'hidden',
      marginBottom: 6,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 13,
      gap: 12,
    },
    blockRow: {
      paddingHorizontal: 14,
      paddingVertical: 13,
      gap: 10,
    },
    blockHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    themeSegment: {
      flexDirection: 'row',
      backgroundColor: colors.elevated,
      borderRadius: 12,
      padding: 3,
      gap: 2,
    },
    themeSegmentBtn: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    themeSegmentBtnActive: {
      backgroundColor: colors.accent,
    },
    themeSegmentText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    themeSegmentTextActive: {
      color: colors.onAccent,
      fontWeight: '700',
    },
    accentWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingVertical: 2,
    },
    accentChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    accentChipActive: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accentBorder,
    },
    accentSwatch: {
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    accentChipLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    accentChipLabelActive: {
      color: colors.text,
      fontWeight: '700',
    },
    rowIconBox: {
      width: 36,
      height: 36,
      borderRadius: 11,
      backgroundColor: colors.elevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeIndigo: {
      backgroundColor: 'rgba(99, 102, 241, 0.16)',
    },
    badgeAmber: {
      backgroundColor: 'rgba(245, 158, 11, 0.16)',
    },
    badgeEmerald: {
      backgroundColor: 'rgba(16, 185, 129, 0.16)',
    },
    badgeViolet: {
      backgroundColor: 'rgba(139, 92, 246, 0.16)',
    },
    rowTextWrap: {
      flex: 1,
    },
    rowTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.text,
    },
    rowSub: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 1,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.divider,
      marginLeft: 62,
    },
    stepperRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    stepBtn: {
      width: 30,
      height: 30,
      borderRadius: 8,
      backgroundColor: colors.elevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepBtnText: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
    },
    stepVal: {
      minWidth: 28,
      textAlign: 'center',
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    pillBtn: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.accent,
    },
    pillBtnOk: {
      backgroundColor: 'rgba(34, 197, 94, 0.16)',
    },
    pillBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.onAccent,
    },
    pillBtnTextOk: {
      color: '#22C55E',
    },
    versionTag: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    updateStatusCard: {
      padding: 14,
      gap: 8,
    },
    updateStatusHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    updateStatusTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
    updateSizePill: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.accent,
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    updateStatusMsg: {
      fontSize: 12.5,
      color: colors.textSecondary,
      lineHeight: 18,
    },
    updateNotes: {
      fontSize: 12,
      color: colors.textSecondary,
      backgroundColor: colors.elevated,
      padding: 10,
      borderRadius: 10,
      lineHeight: 17,
    },
    progressWrap: {
      gap: 6,
      marginTop: 4,
    },
    progressTrack: {
      height: 7,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      backgroundColor: colors.accent,
      borderRadius: 999,
    },
    progressLabel: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    updateActionsRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 4,
    },
    updateBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 10,
    },
    updateBtnPrimary: {
      backgroundColor: colors.accent,
    },
    updateBtnPrimaryText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.onAccent,
    },
    disabledBtn: {
      opacity: 0.45,
    },
    footer: {
      marginTop: 22,
      alignItems: 'center',
      paddingHorizontal: 12,
      gap: 3,
    },
    footerTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    footerSub: {
      fontSize: 11,
      color: colors.textMuted,
      textAlign: 'center',
    },
    modalCard: {
      width: '100%',
      maxWidth: 400,
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 20,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: '800',
      color: colors.text,
      marginBottom: 8,
    },
    modalDesc: {
      fontSize: 13,
      lineHeight: 18,
      color: colors.textSecondary,
      marginBottom: 14,
    },
    input: {
      width: '100%',
      backgroundColor: colors.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 14,
    },
    modalBtnRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 14,
    },
    modalBtn: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalBtnPrimary: {
      backgroundColor: colors.accent,
    },
    modalBtnSecondary: {
      backgroundColor: colors.elevated,
    },
    modalBtnPrimaryText: {
      color: colors.onAccent,
      fontSize: 14,
      fontWeight: '700',
    },
    modalBtnSecondaryText: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
    },
    chipDeleteBtn: {
      padding: 6,
      marginRight: 4,
    },
    chipFieldLabel: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.textSecondary,
      marginBottom: 6,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    catPickWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
      marginTop: 2,
    },
    catPickPill: {
      paddingHorizontal: 10,
      paddingVertical: 5.5,
      borderRadius: 999,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    catPickPillActive: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accentBorder,
    },
    catPickText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    catPickTextActive: {
      color: colors.accent,
      fontWeight: '700',
    },
  });
