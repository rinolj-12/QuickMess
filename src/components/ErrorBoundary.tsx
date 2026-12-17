import React from 'react';
import {
  Appearance,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  buildDiagnosticReport,
  buildGitHubIssuePayload,
  clearPendingCrash,
  recordDiagnosticError,
  savePendingCrash,
} from '../utils/diagnostics';
import { submitIssueReport } from '../utils/issueReporter';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  showDetails: boolean;
  sharingReport: boolean;
  reportingToGitHub: boolean;
  reportFeedback: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      componentStack: null,
      showDetails: false,
      sharingReport: false,
      reportingToGitHub: false,
      reportFeedback: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
      showDetails: false,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Uncaught render error:', error, info?.componentStack);
    const combinedError = info?.componentStack
      ? Object.assign(new Error(error?.message || String(error)), {
          name: error?.name || 'Error',
          stack: [error?.stack, `Component Stack:\n${info.componentStack}`]
            .filter(Boolean)
            .join('\n\n'),
        })
      : error;
    void recordDiagnosticError('ErrorBoundary', combinedError);
    void savePendingCrash('ErrorBoundary', combinedError);
    this.setState({
      componentStack: info?.componentStack ?? null,
    });
  }

  private handleReset = (): void => {
    this.setState({
      hasError: false,
      error: null,
      componentStack: null,
      showDetails: false,
      sharingReport: false,
      reportingToGitHub: false,
      reportFeedback: null,
    });
    this.props.onReset?.();
  };

  private handleReportToGitHub = async (): Promise<void> => {
    if (this.state.reportingToGitHub) return;
    this.setState({ reportingToGitHub: true, reportFeedback: null });
    try {
      const { error, componentStack } = this.state;
      const summaryParts = [
        error ? `${error.name || 'Error'}: ${error.message || 'Unknown error'}` : '',
        error?.stack || '',
        componentStack ? `Component Stack:\n${componentStack}` : '',
      ].filter(Boolean);
      const payload = await buildGitHubIssuePayload({
        kind: 'crash',
        crashSummary: summaryParts.join('\n\n'),
      });
      const result = await submitIssueReport(payload);
      void clearPendingCrash();
      this.setState({
        reportFeedback:
          result.mode === 'auto'
            ? 'Crash report submitted to GitHub.'
            : 'Opened GitHub Issues in your browser.',
      });
    } catch {
      this.setState({
        reportFeedback: 'Could not open GitHub. Try "Copy Crash Report" instead.',
      });
    } finally {
      this.setState({ reportingToGitHub: false });
    }
  };

  private handleShareCrashReport = async (): Promise<void> => {
    if (this.state.sharingReport) return;
    this.setState({ sharingReport: true });
    try {
      const report = await buildDiagnosticReport();
      await Share.share({
        title: 'QuickMess Crash Report',
        message: report,
      });
    } catch {
      // Non-fatal if share sheet is cancelled or unavailable
    } finally {
      this.setState({ sharingReport: false });
    }
  };

  private toggleDetails = (): void => {
    this.setState((prev) => ({ showDetails: !prev.showDetails }));
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      error,
      componentStack,
      showDetails,
      sharingReport,
      reportingToGitHub,
      reportFeedback,
    } = this.state;
    const errorTitle = error?.name || 'UnexpectedError';
    const errorMessage = error?.message || 'An unexpected error occurred.';
    const stackPreview = (error?.stack || '').split('\n').slice(0, 8).join('\n');
    const componentPreview = (componentStack || '').split('\n').slice(0, 8).join('\n');

    const isDark = Appearance.getColorScheme() !== 'light';
    const styles = getErrorBoundaryStyles(isDark);

    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Text style={styles.iconText}>!</Text>
          </View>

          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.subtitle}>
            QuickMess ran into an unexpected error. Your saved session and offline QR codes are safe.
          </Text>

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={this.handleReset}
            activeOpacity={0.85}
          >
            <Text style={styles.primaryButtonText}>Restart / Return Home</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryButton, { marginBottom: 8 }]}
            onPress={() => void this.handleReportToGitHub()}
            activeOpacity={0.8}
            disabled={reportingToGitHub || sharingReport}
          >
            <Text style={styles.secondaryButtonText}>
              {reportingToGitHub ? 'Opening GitHub…' : 'Report to GitHub'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => void this.handleShareCrashReport()}
            activeOpacity={0.8}
            disabled={sharingReport || reportingToGitHub}
          >
            <Text style={styles.secondaryButtonText}>
              {sharingReport ? 'Preparing Report…' : 'Copy Crash Report'}
            </Text>
          </TouchableOpacity>

          {reportFeedback ? (
            <Text style={styles.feedbackText}>{reportFeedback}</Text>
          ) : null}

          <TouchableOpacity
            style={styles.detailsToggle}
            onPress={this.toggleDetails}
            activeOpacity={0.7}
          >
            <Text style={styles.detailsToggleText}>
              {showDetails ? 'Hide Technical Details ▲' : 'Show Technical Details ▼'}
            </Text>
          </TouchableOpacity>

          {showDetails && (
            <ScrollView style={styles.detailsBox} contentContainerStyle={styles.detailsContent}>
              <Text style={styles.detailsLabel}>{errorTitle}</Text>
              <Text style={styles.detailsText}>{errorMessage}</Text>
              {stackPreview ? (
                <>
                  <Text style={[styles.detailsLabel, styles.detailsSectionSpacing]}>Stack</Text>
                  <Text style={styles.detailsMono}>{stackPreview}</Text>
                </>
              ) : null}
              {componentPreview ? (
                <>
                  <Text style={[styles.detailsLabel, styles.detailsSectionSpacing]}>
                    Component Stack
                  </Text>
                  <Text style={styles.detailsMono}>{componentPreview}</Text>
                </>
              ) : null}
            </ScrollView>
          )}
        </View>
      </View>
    );
  }
}

export default ErrorBoundary;

const getErrorBoundaryStyles = (isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDark ? '#000000' : '#F5F5F7',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: isDark ? '#101012' : '#FFFFFF',
      borderRadius: 20,
      padding: 24,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(17, 17, 19, 0.08)',
      alignItems: 'center',
    },
    iconCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: isDark ? 'rgba(249, 115, 22, 0.16)' : 'rgba(234, 88, 12, 0.12)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(249, 115, 22, 0.38)' : 'rgba(234, 88, 12, 0.30)',
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 16,
    },
    iconText: {
      color: isDark ? '#F97316' : '#EA580C',
      fontSize: 28,
      fontWeight: '800',
      lineHeight: 32,
    },
    title: {
      color: isDark ? '#F5F5F7' : '#111113',
      fontSize: 22,
      fontWeight: '800',
      textAlign: 'center',
      marginBottom: 8,
    },
    subtitle: {
      color: isDark ? '#9A9AA0' : '#5C5C63',
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      marginBottom: 24,
    },
    primaryButton: {
      width: '100%',
      backgroundColor: '#F97316',
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: 'center',
      marginBottom: 10,
    },
    primaryButtonText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '800',
    },
    secondaryButton: {
      width: '100%',
      backgroundColor: isDark ? '#1A1A1D' : '#EAEAEF',
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 17, 19, 0.10)',
      alignItems: 'center',
      marginBottom: 12,
    },
    secondaryButtonText: {
      color: isDark ? '#F5F5F7' : '#111113',
      fontSize: 14,
      fontWeight: '700',
    },
    feedbackText: {
      color: isDark ? '#9A9AA0' : '#5C5C63',
      fontSize: 12,
      textAlign: 'center',
      marginBottom: 8,
    },
    detailsToggle: {
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    detailsToggleText: {
      color: isDark ? '#FB923C' : '#EA580C',
      fontSize: 13,
      fontWeight: '600',
    },
    detailsBox: {
      width: '100%',
      maxHeight: 200,
      marginTop: 10,
      backgroundColor: isDark ? '#1A1A1D' : '#EAEAEF',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 17, 19, 0.08)',
    },
    detailsContent: {
      padding: 12,
    },
    detailsLabel: {
      color: isDark ? '#F87171' : '#DC2626',
      fontSize: 12,
      fontWeight: '700',
      marginBottom: 4,
    },
    detailsSectionSpacing: {
      marginTop: 10,
      color: isDark ? '#9A9AA0' : '#5C5C63',
    },
    detailsText: {
      color: isDark ? '#F5F5F7' : '#111113',
      fontSize: 12,
      lineHeight: 17,
    },
    detailsMono: {
      color: isDark ? '#C7C7CC' : '#3A3A40',
      fontSize: 11,
      lineHeight: 16,
      fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    },
  });
