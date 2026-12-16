import Constants from 'expo-constants';

/**
 * GitHub repository in `owner/repo` format used for manual update checks.
 * Update this constant if you fork or rename the repository.
 */
export const GITHUB_REPO = 'rinolj-12/QuickMess';

export const CURRENT_APP_VERSION: string =
  Constants.expoConfig?.version ?? '1.0.0';

export type UpdateCheckStatus =
  | 'up-to-date'
  | 'update-available'
  | 'not-published'
  | 'error';

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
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

const REQUEST_TIMEOUT_MS = 10_000;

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

/**
 * Privacy-friendly, strictly on-demand update checker against GitHub Releases.
 * Never auto-polls on app launch and sends no analytics or device identifiers.
 */
export async function checkForUpdates(
  currentVersion: string = CURRENT_APP_VERSION,
): Promise<UpdateCheckResult> {
  const releasesPageUrl = `https://github.com/${GITHUB_REPO}/releases`;
  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      return {
        status: 'not-published',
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
    const releaseNotes = typeof data.body === 'string' && data.body.trim() ? data.body.trim() : null;
    const apkAsset = Array.isArray(data.assets)
      ? data.assets.find(
          (a) =>
            typeof a?.name === 'string' &&
            a.name.toLowerCase().endsWith('.apk') &&
            typeof a.browser_download_url === 'string' &&
            a.browser_download_url.length > 0,
        )
      : undefined;
    const apkDownloadUrl = apkAsset?.browser_download_url ?? null;
    const apkName = apkAsset?.name ?? null;
    const apkSizeBytes =
      typeof apkAsset?.size === 'number' && Number.isFinite(apkAsset.size) ? apkAsset.size : null;

    if (!latestVersion) {
      return {
        status: 'not-published',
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

    if (compareSemver(latestVersion, currentVersion) > 0) {
      return {
        status: 'update-available',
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
      currentVersion,
      latestVersion: null,
      releaseUrl: releasesPageUrl,
      releaseNotes: null,
      apkDownloadUrl: null,
      apkName: null,
      apkSizeBytes: null,
      message: isAbort
        ? 'Request timed out while checking GitHub Releases. Please try again.'
        : 'Could not reach GitHub. Check your internet connection and try again.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
