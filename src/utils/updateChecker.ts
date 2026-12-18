import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import appConfig from '../../app.json';

/**
 * GitHub repository in `owner/repo` format used for fallback release checks.
 */
export const GITHUB_REPO = 'rinolj-12/QuickMess';

const VERSION_JSON_BASE_URL =
  'https://raw.githubusercontent.com/rinolj-12/QuickMess/main/version.json';

const LAST_AUTO_CHECK_KEY = 'quickmess_last_auto_update_check_ms';
const SKIPPED_VERSION_KEY = 'quickmess_skipped_update_version';

/**
 * Version of the APK actually installed on the device (Android `versionName`).
 *
 * Read from the native layer first because `app.json` is baked into the JS bundle
 * at build time, and Gradle can reuse a stale bundle after a version-only bump
 * (that is how 1.2.0 builds reported "1.1.0"). Falls back to `app.json` on web
 * or when the native module is unavailable.
 */
export const CURRENT_APP_VERSION: string =
  Application.nativeApplicationVersion?.trim() || appConfig.expo.version;

export type UpdateCheckStatus =
  | 'up-to-date'
  | 'update-available'
  | 'not-published'
  | 'error';

export type UpdateDistributionMode = 'in-app' | 'manual';

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  distributionMode: UpdateDistributionMode;
  hasUpdate: boolean;
  isForceUpdate: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  apkDownloadUrl: string | null;
  apkName: string | null;
  apkSizeBytes: number | null;
  message: string;
}

export function formatApkSize(bytes: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

const REQUEST_TIMEOUT_MS = 8_000;

function parseSemverParts(version: string): number[] {
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0];
  return cleaned.split('.').map((part) => {
    const num = Number.parseInt(part, 10);
    return Number.isFinite(num) ? num : 0;
  });
}

/**
 * Returns > 0 if `a > b`, < 0 if `a < b`, or 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const partsA = parseSemverParts(a);
  const partsB = parseSemverParts(b);
  const maxLen = Math.max(partsA.length, partsB.length, 3);

  for (let i = 0; i < maxLen; i += 1) {
    const valA = partsA[i] ?? 0;
    const valB = partsB[i] ?? 0;
    if (valA !== valB) {
      return valA > valB ? 1 : -1;
    }
  }
  return 0;
}

interface VersionJsonChannel {
  latestVersion?: unknown;
  minRequiredVersion?: unknown;
  releaseNotes?: unknown;
  apkUrl?: unknown;
  apkSizeBytes?: unknown;
  releaseUrl?: unknown;
}

interface VersionJsonPayload {
  public?: VersionJsonChannel;
}

function extractApkNameFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const clean = url.split('?')[0];
    const lastSeg = clean.substring(clean.lastIndexOf('/') + 1);
    return lastSeg && lastSeg.toLowerCase().endsWith('.apk') ? lastSeg : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, headers?: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function checkGitHubReleasesFallback(currentVersion: string): Promise<UpdateCheckResult> {
  const releasesPageUrl = `https://github.com/${GITHUB_REPO}/releases`;
  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

  try {
    const response = await fetchWithTimeout(apiUrl, {
      Accept: 'application/vnd.github+json',
    });

    if (response.status === 404) {
      return {
        status: 'not-published',
        distributionMode: 'in-app',
        hasUpdate: false,
        isForceUpdate: false,
        currentVersion,
        latestVersion: null,
        releaseUrl: releasesPageUrl,
        releaseNotes: null,
        apkDownloadUrl: null,
        apkName: null,
        apkSizeBytes: null,
        message: 'No GitHub releases have been published yet.',
      };
    }

    if (!response.ok) {
      return {
        status: 'error',
        distributionMode: 'in-app',
        hasUpdate: false,
        isForceUpdate: false,
        currentVersion,
        latestVersion: null,
        releaseUrl: releasesPageUrl,
        releaseNotes: null,
        apkDownloadUrl: null,
        apkName: null,
        apkSizeBytes: null,
        message: `GitHub returned HTTP ${response.status}. Please try again later.`,
      };
    }

    const data = (await response.json()) as {
      tag_name?: string;
      name?: string;
      html_url?: string;
      body?: string;
      assets?: Array<{
        name?: string;
        browser_download_url?: string;
        size?: number;
      }>;
    };

    const rawTag = (data.tag_name || data.name || '').trim();
    const latestVersion = rawTag.replace(/^v/i, '') || null;
    const releaseUrl = data.html_url || releasesPageUrl;
    const releaseNotes =
      typeof data.body === 'string' && data.body.trim() ? data.body.trim() : null;

    const apkAssets = Array.isArray(data.assets)
      ? data.assets.filter(
          (a) =>
            typeof a?.name === 'string' &&
            a.name.toLowerCase().endsWith('.apk') &&
            typeof a.browser_download_url === 'string' &&
            a.browser_download_url.length > 0,
        )
      : [];

    const apkAsset =
      apkAssets.find((a) => a.name?.toLowerCase().includes('arm64')) ?? apkAssets[0];

    const apkDownloadUrl = apkAsset?.browser_download_url ?? null;
    const apkName = apkAsset?.name ?? null;
    const apkSizeBytes =
      typeof apkAsset?.size === 'number' && Number.isFinite(apkAsset.size) && apkAsset.size > 0
        ? apkAsset.size
        : null;

    if (!latestVersion) {
      return {
        status: 'not-published',
        distributionMode: 'in-app',
        hasUpdate: false,
        isForceUpdate: false,
        currentVersion,
        latestVersion: null,
        releaseUrl,
        releaseNotes: null,
        apkDownloadUrl: null,
        apkName: null,
        apkSizeBytes: null,
        message: 'No versioned release tag was found.',
      };
    }

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    if (hasUpdate) {
      return {
        status: 'update-available',
        distributionMode: 'in-app',
        hasUpdate: true,
        isForceUpdate: false,
        currentVersion,
        latestVersion,
        releaseUrl,
        releaseNotes,
        apkDownloadUrl,
        apkName,
        apkSizeBytes,
        message: `Version v${latestVersion} is available (you have v${currentVersion}).`,
      };
    }

    return {
      status: 'up-to-date',
      distributionMode: 'in-app',
      hasUpdate: false,
      isForceUpdate: false,
      currentVersion,
      latestVersion,
      releaseUrl,
      releaseNotes,
      apkDownloadUrl,
      apkName,
      apkSizeBytes,
      message: `You're up to date on v${currentVersion}.`,
    };
  } catch (error) {
    const isAbort =
      error &&
      typeof error === 'object' &&
      'name' in error &&
      String(error.name) === 'AbortError';

    return {
      status: 'error',
      distributionMode: 'in-app',
      hasUpdate: false,
      isForceUpdate: false,
      currentVersion,
      latestVersion: null,
      releaseUrl: releasesPageUrl,
      releaseNotes: null,
      apkDownloadUrl: null,
      apkName: null,
      apkSizeBytes: null,
      message: isAbort
        ? 'Request timed out while checking for updates. Please try again.'
        : 'Could not reach GitHub. Check your internet connection and try again.',
    };
  }
}

/**
 * Rate-limit-proof update checker backed by `version.json` on raw.githubusercontent.com,
 * with fallback to GitHub Releases API if `version.json` returns 404 or fails to parse.
 */
export async function checkForUpdates(
  currentVersion: string = CURRENT_APP_VERSION,
): Promise<UpdateCheckResult> {
  const defaultReleaseUrl = `https://github.com/${GITHUB_REPO}/releases/latest`;
  const manifestUrl = `${VERSION_JSON_BASE_URL}?t=${Date.now()}`;

  try {
    const response = await fetchWithTimeout(manifestUrl);

    if (response.status === 404) {
      return checkGitHubReleasesFallback(currentVersion);
    }

    if (!response.ok) {
      return {
        status: 'error',
        distributionMode: 'in-app',
        hasUpdate: false,
        isForceUpdate: false,
        currentVersion,
        latestVersion: null,
        releaseUrl: defaultReleaseUrl,
        releaseNotes: null,
        apkDownloadUrl: null,
        apkName: null,
        apkSizeBytes: null,
        message: `Update server returned HTTP ${response.status}. Please try again later.`,
      };
    }

    let payload: VersionJsonPayload;
    try {
      payload = (await response.json()) as VersionJsonPayload;
    } catch {
      return checkGitHubReleasesFallback(currentVersion);
    }

    const channel = payload?.public;
    const latestVersion =
      typeof channel?.latestVersion === 'string' && channel.latestVersion.trim()
        ? channel.latestVersion.trim().replace(/^v/i, '')
        : null;

    if (!latestVersion) {
      return checkGitHubReleasesFallback(currentVersion);
    }

    const minRequiredVersion =
      typeof channel?.minRequiredVersion === 'string' && channel.minRequiredVersion.trim()
        ? channel.minRequiredVersion.trim().replace(/^v/i, '')
        : null;

    const releaseNotes =
      typeof channel?.releaseNotes === 'string' && channel.releaseNotes.trim()
        ? channel.releaseNotes.trim()
        : null;

    const apkDownloadUrl =
      typeof channel?.apkUrl === 'string' && channel.apkUrl.trim()
        ? channel.apkUrl.trim()
        : null;

    const apkSizeBytes =
      typeof channel?.apkSizeBytes === 'number' &&
      Number.isFinite(channel.apkSizeBytes) &&
      channel.apkSizeBytes > 0
        ? channel.apkSizeBytes
        : null;

    const releaseUrl =
      typeof channel?.releaseUrl === 'string' && channel.releaseUrl.trim()
        ? channel.releaseUrl.trim()
        : defaultReleaseUrl;

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const isForceUpdate = Boolean(
      minRequiredVersion && compareSemver(minRequiredVersion, currentVersion) > 0,
    );

    if (hasUpdate) {
      return {
        status: 'update-available',
        distributionMode: 'in-app',
        hasUpdate: true,
        isForceUpdate,
        currentVersion,
        latestVersion,
        releaseUrl,
        releaseNotes,
        apkDownloadUrl,
        apkName: extractApkNameFromUrl(apkDownloadUrl),
        apkSizeBytes,
        message: `Version v${latestVersion} is available (you have v${currentVersion}).`,
      };
    }

    return {
      status: 'up-to-date',
      distributionMode: 'in-app',
      hasUpdate: false,
      isForceUpdate: false,
      currentVersion,
      latestVersion,
      releaseUrl,
      releaseNotes,
      apkDownloadUrl,
      apkName: extractApkNameFromUrl(apkDownloadUrl),
      apkSizeBytes,
      message: `You're up to date on v${currentVersion}.`,
    };
  } catch (error) {
    const isAbort =
      error &&
      typeof error === 'object' &&
      'name' in error &&
      String(error.name) === 'AbortError';

    return {
      status: 'error',
      distributionMode: 'in-app',
      hasUpdate: false,
      isForceUpdate: false,
      currentVersion,
      latestVersion: null,
      releaseUrl: defaultReleaseUrl,
      releaseNotes: null,
      apkDownloadUrl: null,
      apkName: null,
      apkSizeBytes: null,
      message: isAbort
        ? 'Request timed out while checking for updates. Please try again.'
        : 'Could not reach GitHub. Check your internet connection and try again.',
    };
  }
}

export async function shouldRunAutoUpdateCheck(
  cooldownMs: number = 12 * 60 * 60 * 1000,
): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(LAST_AUTO_CHECK_KEY);
    if (!raw) return true;
    const lastMs = Number.parseInt(raw, 10);
    if (!Number.isFinite(lastMs) || lastMs <= 0) return true;
    return Date.now() - lastMs >= cooldownMs;
  } catch {
    return false;
  }
}

export async function markAutoUpdateCheckDone(): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_AUTO_CHECK_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

export async function getSkippedUpdateVersion(): Promise<string | null> {
  try {
    const val = await AsyncStorage.getItem(SKIPPED_VERSION_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export async function setSkippedUpdateVersion(version: string): Promise<void> {
  try {
    await AsyncStorage.setItem(SKIPPED_VERSION_KEY, version.trim());
  } catch {
    // ignore storage errors
  }
}
