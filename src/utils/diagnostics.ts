import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { Platform } from 'react-native';
import appConfig from '../../app.json';
import { loadVisualEffectsPref } from './motionPrefs';
import { CURRENT_APP_VERSION } from './updateChecker';

export const DIAGNOSTICS_STORAGE_KEY = 'quickmess_diag_log_v1';
export const PENDING_CRASH_STORAGE_KEY = 'quickmess_pending_crash_v1';

const MAX_DIAGNOSTIC_ENTRIES = 20;
const MAX_PERF_ENTRIES = 15;
const MAX_MESSAGE_CHARS = 400;
const MAX_STACK_LINES = 10;
const MAX_STACK_CHARS = 700;

export interface DiagnosticLogEntry {
  timestamp: string;
  context: string;
  message: string;
  stack?: string;
}

export interface PendingCrashInfo {
  timestamp: string;
  context: string;
  message: string;
  stack?: string;
  summary: string;
}

export interface PerfNoteEntry {
  timestamp: string;
  screen: string;
  durationMs: number;
  detail?: string;
}

export interface JankSampleResult {
  avgFps: number;
  worstFrameMs: number;
  droppedFrames: number;
  sampledMs: number;
  frameCount: number;
}

export interface DeviceMetadata {
  manufacturer: string;
  brand: string;
  model: string;
  release: string;
  apiLevel: string;
  deviceLabel: string;
  osLine: string;
}

export type GitHubIssueKind = 'crash' | 'sluggish' | 'bug';

export interface GitHubIssueOptions {
  kind: GitHubIssueKind;
  userNote?: string;
  perfSample?: {
    avgFps: number;
    worstFrameMs: number;
    droppedFrames: number;
  };
  crashSummary?: string;
}

export interface GitHubIssuePayload {
  title: string;
  body: string;
  labels: string[];
}

const SENSITIVE_QUOTED_KV_RE =
  /(['"]?\b(?:pin|password|passwd|pwd|otp|otpNo|token|access_?token|refresh_?token|auth|authorization|cookie|secret|regNo|rno|logId|internalId|mobno|mobileNo)\b['"]?\s*[:=]\s*)(["'])((?:\\.|(?!\2).)*)\2/gi;

const SENSITIVE_UNQUOTED_KV_RE =
  /(\b(?:pin|password|passwd|pwd|otp|otpNo|token|access_?token|refresh_?token|auth|authorization|cookie|secret|regNo|rno|logId|internalId|mobno|mobileNo)\b\s*[:=]\s*)([^\s,}&)'"\]]+)/gi;

const BEARER_TOKEN_RE = /(\bBearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const VIT_REGNO_RE = /\b\d{2}[A-Za-z]{3}\d{4}\b/g;

/**
 * Redacts credentials, tokens, PINs, and student identifiers before persistence or sharing.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return '';
  return input
    .replace(BEARER_TOKEN_RE, '$1[REDACTED]')
    .replace(SENSITIVE_QUOTED_KV_RE, '$1$2[REDACTED]$2')
    .replace(SENSITIVE_UNQUOTED_KV_RE, '$1[REDACTED]')
    .replace(VIT_REGNO_RE, '[REDACTED_REGNO]');
}

function readStringField(record: Record<string, unknown>, key: string): string {
  const val = record[key];
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

/**
 * Extracts safe device manufacturer, brand, model, and OS release details from Platform.constants.
 */
export function getDeviceMetadata(): DeviceMetadata {
  const constants = (Platform.constants ?? {}) as Record<string, unknown>;
  const manufacturer = redactSensitiveText(readStringField(constants, 'Manufacturer'));
  const brand = redactSensitiveText(readStringField(constants, 'Brand'));
  const model = redactSensitiveText(readStringField(constants, 'Model'));
  const release = redactSensitiveText(readStringField(constants, 'Release'));
  const versionField = redactSensitiveText(readStringField(constants, 'Version'));
  const apiLevel = versionField || String(Platform.Version ?? '');

  const parts: string[] = [];
  if (manufacturer) {
    parts.push(manufacturer);
  }
  if (brand && brand.toLowerCase() !== manufacturer.toLowerCase()) {
    parts.push(brand);
  }
  if (model) {
    const joinedLower = parts.join(' ').toLowerCase();
    if (!joinedLower || !model.toLowerCase().startsWith(joinedLower)) {
      parts.push(model);
    }
  }

  const deviceLabel =
    parts.length > 0
      ? parts.join(' ')
      : Platform.OS === 'web'
        ? 'Web Browser'
        : 'Unknown Device';

  const osLine =
    Platform.OS === 'android'
      ? release
        ? `Android ${release} (API ${apiLevel || '?'})`
        : `Android (API ${apiLevel || '?'})`
      : `${Platform.OS} (${String(Platform.Version)})`;

  return {
    manufacturer,
    brand,
    model,
    release,
    apiLevel,
    deviceLabel,
    osLine,
  };
}

function trimStack(rawStack?: string): string | undefined {
  if (!rawStack) return undefined;
  const cleaned = redactSensitiveText(rawStack)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, MAX_STACK_LINES)
    .join('\n');
  if (!cleaned) return undefined;
  return cleaned.length > MAX_STACK_CHARS
    ? `${cleaned.slice(0, MAX_STACK_CHARS)}…`
    : cleaned;
}

function extractErrorDetails(error: unknown): { message: string; stack?: string } {
  let rawMessage = 'Unknown error';
  let rawStack: string | undefined;

  if (error instanceof Error) {
    const errName = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    rawMessage = `${errName}${error.message || 'Error'}`;
    rawStack = error.stack;
  } else if (typeof error === 'string') {
    rawMessage = error;
  } else if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      rawMessage = rec.message;
    } else {
      try {
        rawMessage = JSON.stringify(error);
      } catch {
        rawMessage = String(error);
      }
    }
    if (typeof rec.stack === 'string' && rec.stack.trim()) {
      rawStack = rec.stack;
    }
  } else if (error !== undefined && error !== null) {
    rawMessage = String(error);
  }

  const redactedMsg = redactSensitiveText(rawMessage).trim() || 'Unknown error';
  const message =
    redactedMsg.length > MAX_MESSAGE_CHARS
      ? `${redactedMsg.slice(0, MAX_MESSAGE_CHARS)}…`
      : redactedMsg;

  return {
    message,
    stack: trimStack(rawStack),
  };
}

function parseEntries(raw: string | null): DiagnosticLogEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: DiagnosticLogEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.timestamp !== 'string' || typeof rec.message !== 'string') continue;
      valid.push({
        timestamp: rec.timestamp,
        context: typeof rec.context === 'string' ? rec.context : 'unknown',
        message: redactSensitiveText(rec.message),
        stack: typeof rec.stack === 'string' ? trimStack(rec.stack) : undefined,
      });
    }
    return valid.slice(-MAX_DIAGNOSTIC_ENTRIES);
  } catch {
    return [];
  }
}

let writeQueue: Promise<void> = Promise.resolve();

/**
 * Records a sanitized error entry into the capped local ring buffer in AsyncStorage.
 */
export function recordDiagnosticError(context: string, error: unknown): Promise<void> {
  const { message, stack } = extractErrorDetails(error);
  const entry: DiagnosticLogEntry = {
    timestamp: new Date().toISOString(),
    context: redactSensitiveText(context.trim() || 'app').slice(0, 64),
    message,
    ...(stack ? { stack } : {}),
  };

  writeQueue = writeQueue
    .then(async () => {
      const existingRaw = await AsyncStorage.getItem(DIAGNOSTICS_STORAGE_KEY);
      const existing = parseEntries(existingRaw);
      const next = [...existing, entry].slice(-MAX_DIAGNOSTIC_ENTRIES);
      await AsyncStorage.setItem(DIAGNOSTICS_STORAGE_KEY, JSON.stringify(next));
    })
    .catch(() => {
      // Never throw from diagnostic logging
    });

  return writeQueue;
}

function buildPendingCrashPayload(context: string, error: unknown): PendingCrashInfo {
  const { message, stack } = extractErrorDetails(error);
  const safeContext = redactSensitiveText(context.trim() || 'fatal_js').slice(0, 64);
  const summaryLines = [`[${safeContext}] ${message}`];
  if (stack) {
    summaryLines.push(stack);
  }
  return {
    timestamp: new Date().toISOString(),
    context: safeContext,
    message,
    ...(stack ? { stack } : {}),
    summary: redactSensitiveText(summaryLines.join('\n')),
  };
}

function parsePendingCrash(raw: string | null): PendingCrashInfo | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.message !== 'string' || !parsed.message.trim()) return null;
    const context =
      typeof parsed.context === 'string' && parsed.context.trim()
        ? redactSensitiveText(parsed.context)
        : 'fatal_js';
    const message = redactSensitiveText(parsed.message);
    const stack = typeof parsed.stack === 'string' ? trimStack(parsed.stack) : undefined;
    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? redactSensitiveText(parsed.summary)
        : stack
          ? `[${context}] ${message}\n${stack}`
          : `[${context}] ${message}`;

    return {
      timestamp:
        typeof parsed.timestamp === 'string' ? parsed.timestamp : new Date().toISOString(),
      context,
      message,
      ...(stack ? { stack } : {}),
      summary,
    };
  } catch {
    return null;
  }
}

/**
 * Persists a sanitized pending crash flag so the next launch can offer a one-tap report.
 */
export async function savePendingCrash(context: string, error: unknown): Promise<void> {
  try {
    const payload = buildPendingCrashPayload(context, error);
    await AsyncStorage.setItem(PENDING_CRASH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Never throw from crash persistence
  }
}

/**
 * Reads any pending crash summary without clearing it.
 */
export async function peekPendingCrash(): Promise<PendingCrashInfo | null> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_CRASH_STORAGE_KEY);
    return parsePendingCrash(raw);
  } catch {
    return null;
  }
}

/**
 * Reads and clears any pending crash summary stored by a previous fatal crash.
 */
export async function consumePendingCrash(): Promise<PendingCrashInfo | null> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_CRASH_STORAGE_KEY);
    await AsyncStorage.removeItem(PENDING_CRASH_STORAGE_KEY).catch(() => {});
    return parsePendingCrash(raw);
  } catch {
    return null;
  }
}

/**
 * Clears the pending crash flag once dismissed or submitted.
 */
export async function clearPendingCrash(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PENDING_CRASH_STORAGE_KEY);
  } catch {
    // Non-fatal
  }
}

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;
interface GlobalErrorUtils {
  getGlobalHandler?: () => GlobalErrorHandler | undefined;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
}

let globalCrashHandlerInstalled = false;

/**
 * Wraps React Native's ErrorUtils global handler once to capture fatal JS crashes
 * into both the diagnostic ring buffer and quickmess_pending_crash_v1 before delegating.
 */
export function installGlobalCrashHandler(): void {
  if (globalCrashHandlerInstalled) return;

  const errorUtils = (globalThis as { ErrorUtils?: GlobalErrorUtils }).ErrorUtils;
  if (!errorUtils?.setGlobalHandler) return;

  globalCrashHandlerInstalled = true;
  const originalHandler = errorUtils.getGlobalHandler?.();

  errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    const context = isFatal === false ? 'unhandled_js' : 'fatal_js';
    void recordDiagnosticError(context, error);
    if (isFatal !== false) {
      void savePendingCrash('fatal_js', error);
    }
    originalHandler?.(error, isFatal);
  });
}

// ── Lightweight In-Memory Jank / Sluggishness Ring Buffer ───────────────────

const perfNotesBuffer: PerfNoteEntry[] = [];

/**
 * Records a lightweight performance note in memory (max 15 entries, zero disk I/O).
 */
export function recordPerfNote(screen: string, durationMs: number, detail?: string): void {
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0;
  const safeScreen = redactSensitiveText(screen.trim() || 'app').slice(0, 48);
  const safeDetail = detail ? redactSensitiveText(detail.trim()).slice(0, 120) : undefined;

  perfNotesBuffer.push({
    timestamp: new Date().toISOString(),
    screen: safeScreen,
    durationMs: safeDuration,
    ...(safeDetail ? { detail: safeDetail } : {}),
  });

  while (perfNotesBuffer.length > MAX_PERF_ENTRIES) {
    perfNotesBuffer.shift();
  }
}

export function getRecentPerfNotes(): PerfNoteEntry[] {
  return [...perfNotesBuffer];
}

/**
 * On-demand rAF frame-time sampler for "Report Lag / Bug" (0% overhead during normal use).
 */
export function runQuickJankSample(durationMs = 1500): Promise<JankSampleResult> {
  const targetMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1500;
  const raf = globalThis.requestAnimationFrame;
  const caf = globalThis.cancelAnimationFrame;

  if (typeof raf !== 'function') {
    return Promise.resolve({
      avgFps: 0,
      worstFrameMs: 0,
      droppedFrames: 0,
      sampledMs: 0,
      frameCount: 0,
    });
  }

  const getNow = (): number =>
    typeof globalThis.performance?.now === 'function'
      ? globalThis.performance.now()
      : Date.now();

  return new Promise((resolve) => {
    let settled = false;
    let rafId: number | null = null;
    let startTime = 0;
    let prevTime = 0;
    let frameCount = 0;
    let worstFrameMs = 0;
    let droppedFrames = 0;

    const finalize = (endTime: number) => {
      if (settled) return;
      settled = true;
      if (rafId !== null && typeof caf === 'function') {
        try {
          caf(rafId);
        } catch {
          // ignore
        }
      }
      clearTimeout(safetyTimer);
      const sampledMs = startTime > 0 ? Math.max(0, Math.round(endTime - startTime)) : 0;
      const avgFps =
        sampledMs > 0 && frameCount > 0
          ? Math.round((frameCount / (sampledMs / 1000)) * 10) / 10
          : 0;

      resolve({
        avgFps,
        worstFrameMs: Math.round(worstFrameMs * 10) / 10,
        droppedFrames,
        sampledMs,
        frameCount,
      });
    };

    const safetyTimer = setTimeout(() => {
      finalize(getNow());
    }, targetMs + 600);

    const step = (ts: number) => {
      if (settled) return;
      const now = Number.isFinite(ts) && ts > 0 ? ts : getNow();
      if (startTime === 0) {
        startTime = now;
        prevTime = now;
        rafId = raf(step);
        return;
      }

      const delta = Math.max(0, now - prevTime);
      prevTime = now;
      frameCount += 1;
      if (delta > worstFrameMs) {
        worstFrameMs = delta;
      }
      if (delta > 25) {
        droppedFrames += 1;
      }

      if (now - startTime >= targetMs) {
        finalize(now);
        return;
      }

      rafId = raf(step);
    };

    rafId = raf(step);
  });
}

function getAppVariantMetadata(): { isPro: boolean; variantLabel: string; shortTag: string } {
  const isPro = appConfig?.expo?.android?.package === 'com.rinol.quickmess.private';
  return {
    isPro,
    variantLabel: isPro ? 'Pro (quickmess-private)' : 'Public (quickmess)',
    shortTag: isPro ? 'QuickMess Pro' : 'QuickMess',
  };
}

/**
 * Builds a shareable, redacted diagnostic report with device metadata and recent errors.
 */
export async function buildDiagnosticReport(): Promise<string> {
  await writeQueue.catch(() => {});

  const [rawEntries, visualEffects] = await Promise.all([
    AsyncStorage.getItem(DIAGNOSTICS_STORAGE_KEY).catch(() => null),
    loadVisualEffectsPref().catch(() => 'full' as const),
  ]);

  const entries = parseEntries(rawEntries);
  const { variantLabel } = getAppVariantMetadata();
  const device = getDeviceMetadata();
  const buildVer = Application.nativeBuildVersion
    ? ` (build ${Application.nativeBuildVersion})`
    : '';

  const lines: string[] = [
    'QuickMess Diagnostic Report',
    '===========================',
    `Variant: ${variantLabel}`,
    `App Version: v${CURRENT_APP_VERSION}${buildVer}`,
    `Device: ${device.deviceLabel}`,
    `OS: ${device.osLine}`,
    `Visual Effects: ${visualEffects}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    `Recent Errors (${entries.length}/${MAX_DIAGNOSTIC_ENTRIES}):`,
  ];

  if (entries.length === 0) {
    lines.push('No recent errors recorded.');
  } else {
    const newestFirst = [...entries].reverse();
    newestFirst.forEach((entry, index) => {
      lines.push('');
      lines.push(`[${index + 1}] ${entry.timestamp} [${entry.context}]`);
      lines.push(`Message: ${entry.message}`);
      if (entry.stack) {
        lines.push(`Stack:\n${entry.stack}`);
      }
    });
  }

  return redactSensitiveText(lines.join('\n'));
}

function formatSingleLinePreview(text: string, maxLen = 72): string {
  const firstLine = text.split('\n').find((line) => line.trim().length > 0)?.trim() || '';
  if (!firstLine) return '';
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1)}…` : firstLine;
}

/**
 * Builds a Markdown-formatted, strictly redacted GitHub Issue payload.
 */
export async function buildGitHubIssuePayload(
  options: GitHubIssueOptions,
): Promise<GitHubIssuePayload> {
  await writeQueue.catch(() => {});

  const [rawEntries, visualEffects] = await Promise.all([
    AsyncStorage.getItem(DIAGNOSTICS_STORAGE_KEY).catch(() => null),
    loadVisualEffectsPref().catch(() => 'full' as const),
  ]);

  const entries = parseEntries(rawEntries);
  const { variantLabel, shortTag } = getAppVariantMetadata();
  const device = getDeviceMetadata();
  const buildVer = Application.nativeBuildVersion
    ? ` (build ${Application.nativeBuildVersion})`
    : '';
  const userNote = options.userNote ? redactSensitiveText(options.userNote.trim()) : '';
  const crashSummary = options.crashSummary
    ? redactSensitiveText(options.crashSummary.trim())
    : '';

  const labels =
    options.kind === 'crash'
      ? ['bug', 'crash']
      : options.kind === 'sluggish'
        ? ['performance']
        : ['bug'];

  let rawTitle = `[${shortTag}] `;
  if (options.kind === 'crash') {
    const crashSnippet = formatSingleLinePreview(
      crashSummary || entries[entries.length - 1]?.message || '',
      68,
    );
    rawTitle += crashSnippet ? `Crash: ${crashSnippet}` : 'Crash Report';
  } else if (options.kind === 'sluggish') {
    const noteSnippet = formatSingleLinePreview(userNote, 56);
    const fpsPart = options.perfSample ? ` (${options.perfSample.avgFps} FPS)` : '';
    rawTitle += noteSnippet
      ? `Lag${fpsPart}: ${noteSnippet}`
      : `Sluggishness / Lag Report${fpsPart}`;
  } else {
    const noteSnippet = formatSingleLinePreview(userNote, 64);
    rawTitle += noteSnippet ? `Bug: ${noteSnippet}` : 'Bug Report';
  }

  const sections: string[] = [];

  if (userNote) {
    sections.push(`## What Happened\n${userNote}`);
  }

  sections.push(
    [
      '## Environment',
      `- **App Variant**: ${variantLabel}`,
      `- **Version**: v${CURRENT_APP_VERSION}${buildVer}`,
      `- **Device**: ${device.deviceLabel}`,
      `- **OS**: ${device.osLine}`,
      `- **Visual Effects**: ${visualEffects}`,
    ].join('\n'),
  );

  if (crashSummary) {
    sections.push(`## Crash Summary\n\`\`\`\n${crashSummary}\n\`\`\``);
  }

  if (options.perfSample) {
    sections.push(
      [
        '## Live Frame Rate Sample',
        `- **Average FPS**: ${options.perfSample.avgFps}`,
        `- **Worst Frame Time**: ${options.perfSample.worstFrameMs} ms`,
        `- **Dropped Frames (>25ms)**: ${options.perfSample.droppedFrames}`,
      ].join('\n'),
    );
  }

  const perfNotes = getRecentPerfNotes();
  if (perfNotes.length > 0) {
    const noteLines = [...perfNotes]
      .reverse()
      .map(
        (note) =>
          `- \`${note.timestamp}\` **${note.screen}** — ${note.durationMs} ms${note.detail ? ` (${note.detail})` : ''}`,
      );
    sections.push(`## Recent Perf Notes (${perfNotes.length}/${MAX_PERF_ENTRIES})\n${noteLines.join('\n')}`);
  }

  if (entries.length === 0) {
    sections.push(`## Recent Errors (0/${MAX_DIAGNOSTIC_ENTRIES})\nNo recent errors recorded.`);
  } else {
    const newestFirst = [...entries].reverse();
    const errBlocks = newestFirst.map((entry, idx) => {
      const header = `### ${idx + 1}. \`${entry.context}\` (${entry.timestamp})\n${entry.message}`;
      return entry.stack ? `${header}\n\`\`\`\n${entry.stack}\n\`\`\`` : header;
    });
    sections.push(
      `## Recent Errors (${entries.length}/${MAX_DIAGNOSTIC_ENTRIES})\n\n${errBlocks.join('\n\n')}`,
    );
  }

  return {
    title: redactSensitiveText(rawTitle).slice(0, 110),
    body: redactSensitiveText(sections.join('\n\n')),
    labels,
  };
}
