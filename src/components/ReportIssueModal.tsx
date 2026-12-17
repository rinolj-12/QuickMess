import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedModalShell } from './AnimatedModalShell';
import { ScalePressable } from './ScalePressable';
import { useAppTheme, type AppThemeColors } from '../utils/ThemeContext';
import { hapticTap } from '../utils/haptics';
import {
  buildGitHubIssuePayload,
  runQuickJankSample,
  type GitHubIssueKind,
  type GitHubIssuePayload,
  type JankSampleResult,
} from '../utils/diagnostics';
import { submitIssueReport, type IssueSubmitResult } from '../utils/issueReporter';

export interface ReportIssueModalProps {
  visible: boolean;
  mode: GitHubIssueKind;
  crashSummary?: string | null;
  onClose: () => void;
  onSubmitted?: (result: IssueSubmitResult) => void;
}

export function ReportIssueModal({
  visible,
  mode,
  crashSummary,
  onClose,
  onSubmitted,
}: ReportIssueModalProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [activeKind, setActiveKind] = useState<GitHubIssueKind>(mode);
  const [userNote, setUserNote] = useState('');
  const [measuringFps, setMeasuringFps] = useState(false);
  const [perfSample, setPerfSample] = useState<JankSampleResult | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewPayload, setPreviewPayload] = useState<GitHubIssuePayload | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<IssueSubmitResult | null>(null);

  useEffect(() => {
    if (!visible) {
      setUserNote('');
      setMeasuringFps(false);
      setPerfSample(null);
      setPreviewExpanded(false);
      setPreviewPayload(null);
      setSubmitting(false);
      setSharing(false);
      setErrorMessage(null);
      setSubmitSuccess(null);
      return;
    }
    setActiveKind(mode);
  }, [visible, mode]);

  useEffect(() => {
    if (!visible || activeKind !== 'sluggish' || perfSample !== null) return;
    let cancelled = false;
    setMeasuringFps(true);

    void runQuickJankSample(1500)
      .then((sample) => {
        if (!cancelled) {
          setPerfSample(sample);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMeasuringFps(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [visible, activeKind, perfSample]);

  useEffect(() => {
    if (!visible || !previewExpanded) return;
    let cancelled = false;
    void buildGitHubIssuePayload({
      kind: activeKind,
      userNote,
      perfSample: activeKind === 'sluggish' && perfSample ? perfSample : undefined,
      crashSummary: activeKind === 'crash' && crashSummary ? crashSummary : undefined,
    }).then((payload) => {
      if (!cancelled) {
        setPreviewPayload(payload);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, previewExpanded, activeKind, userNote, perfSample, crashSummary]);

  const buildCurrentPayload = () =>
    buildGitHubIssuePayload({
      kind: activeKind,
      userNote,
      perfSample: activeKind === 'sluggish' && perfSample ? perfSample : undefined,
      crashSummary: activeKind === 'crash' && crashSummary ? crashSummary : undefined,
    });

  const handleSubmitToGitHub = async () => {
    if (submitting || sharing) return;
    hapticTap();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const payload = await buildCurrentPayload();
      const result = await submitIssueReport(payload);
      setSubmitSuccess(result);
      onSubmitted?.(result);
      if (result.mode === 'browser') {
        onClose();
      }
    } catch {
      setErrorMessage(
        'Could not open GitHub or reach the issue relay. Try "Share / Copy Instead" below.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleShareFallback = async () => {
    if (submitting || sharing) return;
    hapticTap();
    setErrorMessage(null);
    setSharing(true);
    try {
      const payload = await buildCurrentPayload();
      await Share.share({
        title: payload.title,
        message: `${payload.title}\n\n${payload.body}`,
      });
    } catch {
      setErrorMessage('Could not open the share sheet.');
    } finally {
      setSharing(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    hapticTap();
    onClose();
  };

  const headerIconName =
    activeKind === 'crash'
      ? 'warning-outline'
      : activeKind === 'sluggish'
        ? 'speedometer-outline'
        : 'bug-outline';

  const titleText =
    activeKind === 'crash'
      ? 'QuickMess Crashed Last Session'
      : activeKind === 'sluggish'
        ? 'Report Lag or Bug'
        : 'Report a Bug';

  const subtitleText =
    activeKind === 'crash'
      ? 'A crash log was captured from your last session. Send a sanitized report so it can be fixed.'
      : 'Include a quick note below. Credentials, PINs, tokens, and RegNos are automatically stripped.';

  return (
    <AnimatedModalShell
      visible={visible}
      onRequestClose={handleClose}
      variant="center"
      dismissible={!submitting}
      swipeToDismiss={false}
    >
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.iconBadge}>
            <Ionicons name={headerIconName} size={20} color={colors.accent} />
          </View>

          <View style={styles.headerRight}>
            {mode !== 'crash' ? (
              <View style={styles.kindSwitch}>
                <ScalePressable
                  haptic="none"
                  style={[
                    styles.kindPill,
                    activeKind === 'sluggish' && styles.kindPillActive,
                  ]}
                  onPress={() => {
                    hapticTap();
                    setActiveKind('sluggish');
                  }}
                >
                  <Text
                    style={[
                      styles.kindPillText,
                      activeKind === 'sluggish' && styles.kindPillTextActive,
                    ]}
                  >
                    Lag
                  </Text>
                </ScalePressable>
                <ScalePressable
                  haptic="none"
                  style={[
                    styles.kindPill,
                    activeKind === 'bug' && styles.kindPillActive,
                  ]}
                  onPress={() => {
                    hapticTap();
                    setActiveKind('bug');
                  }}
                >
                  <Text
                    style={[
                      styles.kindPillText,
                      activeKind === 'bug' && styles.kindPillTextActive,
                    ]}
                  >
                    Bug
                  </Text>
                </ScalePressable>
              </View>
            ) : (
              <View style={styles.crashBadge}>
                <Text style={styles.crashBadgeText}>Crash Detected</Text>
              </View>
            )}

            <ScalePressable
              haptic="none"
              style={styles.closeBtn}
              onPress={handleClose}
              disabled={submitting}
              accessibilityLabel="Close report modal"
            >
              <Ionicons name="close" size={18} color={colors.textSecondary} />
            </ScalePressable>
          </View>
        </View>

        <Text style={styles.title}>{titleText}</Text>
        <Text style={styles.subtitle}>{subtitleText}</Text>

        {activeKind === 'sluggish' && (measuringFps || perfSample) ? (
          <View style={styles.fpsPill}>
            {measuringFps ? (
              <>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.fpsPillText}>Measuring frame rate…</Text>
              </>
            ) : perfSample ? (
              <>
                <Ionicons name="pulse-outline" size={15} color={colors.accent} />
                <Text style={styles.fpsPillText}>
                  {perfSample.avgFps} FPS • Worst {perfSample.worstFrameMs} ms •{' '}
                  {perfSample.droppedFrames} dropped
                </Text>
              </>
            ) : null}
          </View>
        ) : null}

        {submitSuccess?.mode === 'auto' ? (
          <View style={styles.successWrap}>
            <View style={styles.successBox}>
              <Ionicons name="checkmark-circle" size={18} color="#10B981" />
              <Text style={styles.successText}>
                Report submitted to GitHub Issues. Thank you!
              </Text>
            </View>
            {submitSuccess.issueUrl ? (
              <ScalePressable
                haptic="none"
                style={styles.secondaryBtn}
                onPress={() => {
                  if (submitSuccess.issueUrl) {
                    void Linking.openURL(submitSuccess.issueUrl).catch(() => {});
                  }
                }}
              >
                <Ionicons name="open-outline" size={16} color={colors.textSecondary} />
                <Text style={styles.secondaryBtnText}>View Issue on GitHub</Text>
              </ScalePressable>
            ) : null}
            <ScalePressable
              haptic="none"
              style={styles.primaryBtn}
              onPress={handleClose}
            >
              <Text style={styles.primaryBtnText}>Done</Text>
            </ScalePressable>
          </View>
        ) : (
          <>
            <TextInput
              style={styles.noteInput}
              placeholder="What were you doing? e.g. scrolling lunch menu"
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={500}
              editable={!submitting}
              value={userNote}
              onChangeText={setUserNote}
            />

            <ScalePressable
              haptic="none"
              style={styles.previewToggle}
              onPress={() => {
                hapticTap();
                setPreviewExpanded((prev) => !prev);
              }}
            >
              <View style={styles.previewToggleLeft}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={15}
                  color={colors.textSecondary}
                />
                <Text style={styles.previewToggleText}>Preview Logs</Text>
              </View>
              <Ionicons
                name={previewExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={colors.textMuted}
              />
            </ScalePressable>

            {previewExpanded ? (
              <ScrollView
                style={styles.previewScroll}
                contentContainerStyle={styles.previewContent}
                showsVerticalScrollIndicator={false}
              >
                {previewPayload ? (
                  <>
                    <Text style={styles.previewTitle}>{previewPayload.title}</Text>
                    <Text style={styles.previewMono}>{previewPayload.body}</Text>
                  </>
                ) : (
                  <Text style={styles.previewMono}>Preparing sanitized preview…</Text>
                )}
              </ScrollView>
            ) : null}

            {errorMessage ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color="#EF4444" />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            <View style={styles.actionsWrap}>
              <ScalePressable
                haptic="none"
                style={[styles.primaryBtn, submitting && styles.disabledBtn]}
                disabled={submitting || sharing}
                onPress={() => void handleSubmitToGitHub()}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={colors.bg} />
                ) : (
                  <Ionicons name="logo-github" size={18} color={colors.bg} />
                )}
                <Text style={styles.primaryBtnText}>
                  {submitting ? 'Sending Report…' : 'Send to GitHub Issues'}
                </Text>
              </ScalePressable>

              <ScalePressable
                haptic="none"
                style={styles.secondaryBtn}
                disabled={submitting || sharing}
                onPress={() => void handleShareFallback()}
              >
                {sharing ? (
                  <ActivityIndicator size="small" color={colors.textSecondary} />
                ) : (
                  <Ionicons name="share-outline" size={16} color={colors.textSecondary} />
                )}
                <Text style={styles.secondaryBtnText}>Share / Copy Instead</Text>
              </ScalePressable>
            </View>
          </>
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
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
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
    kindSwitch: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.elevated,
      borderRadius: 999,
      padding: 3,
      borderWidth: 1,
      borderColor: colors.border,
    },
    kindPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    kindPillActive: {
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    kindPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
    },
    kindPillTextActive: {
      color: colors.accent,
      fontWeight: '700',
    },
    crashBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: 'rgba(239, 68, 68, 0.14)',
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.35)',
    },
    crashBadgeText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: '#EF4444',
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      fontSize: 19.5,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: -0.3,
    },
    subtitle: {
      fontSize: 13.5,
      lineHeight: 19,
      color: colors.textSecondary,
    },
    fpsPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      alignSelf: 'flex-start',
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accentBorder,
    },
    fpsPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text,
    },
    noteInput: {
      minHeight: 74,
      maxHeight: 116,
      borderRadius: 14,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 13.5,
      lineHeight: 19,
      textAlignVertical: 'top',
    },
    previewToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    previewToggleLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    previewToggleText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    previewScroll: {
      maxHeight: 150,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
    },
    previewContent: {
      padding: 12,
      gap: 6,
    },
    previewTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text,
    },
    previewMono: {
      fontSize: 11,
      lineHeight: 16,
      color: colors.textSecondary,
      fontFamily: Platform.select({
        ios: 'Menlo',
        android: 'monospace',
        default: 'monospace',
      }),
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
    successWrap: {
      gap: 10,
      paddingTop: 2,
    },
    successBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: 'rgba(16, 185, 129, 0.12)',
      borderWidth: 1,
      borderColor: 'rgba(16, 185, 129, 0.32)',
    },
    successText: {
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
      color: '#10B981',
      fontWeight: '600',
    },
    actionsWrap: {
      gap: 9,
      paddingTop: 2,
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
    disabledBtn: {
      opacity: 0.7,
    },
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.bg,
    },
    secondaryBtn: {
      height: 42,
      borderRadius: 12,
      backgroundColor: colors.elevated,
      borderWidth: 1,
      borderColor: colors.border,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
    },
    secondaryBtnText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
  });
