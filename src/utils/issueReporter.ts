import { Linking } from 'react-native';
import type { GitHubIssuePayload } from './diagnostics';

// Paste your deployed Cloudflare Worker URL here (leave empty to open GitHub pre-filled in browser).
const ISSUE_RELAY_URL = '';
const GITHUB_REPO = 'rinolj-12/QuickMess';
const APP_VARIANT: 'public' | 'pro' = 'public';

const RELAY_TIMEOUT_MS = 8_000;
const MAX_BROWSER_BODY_CHARS = 3500;

export interface IssueSubmitResult {
  mode: 'auto' | 'browser';
  issueUrl?: string;
}

function truncateForBrowserUrl(body: string): string {
  if (body.length <= MAX_BROWSER_BODY_CHARS) return body;
  const suffix = '\n\n...(truncated for URL length)';
  return `${body.slice(0, MAX_BROWSER_BODY_CHARS - suffix.length)}${suffix}`;
}

async function tryRelaySubmit(
  relayUrl: string,
  payload: GitHubIssuePayload,
): Promise<IssueSubmitResult | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);

  try {
    const response = await fetch(relayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        appVariant: APP_VARIANT,
        title: payload.title,
        body: payload.body,
        labels: payload.labels,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json().catch(() => null)) as {
      ok?: unknown;
      issueUrl?: unknown;
    } | null;

    if (!data || data.ok === false) {
      return null;
    }

    const issueUrl =
      typeof data.issueUrl === 'string' && data.issueUrl.trim()
        ? data.issueUrl.trim()
        : undefined;

    return {
      mode: 'auto',
      issueUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Submits a redacted GitHub issue via the optional Cloudflare relay or opens a pre-filled GitHub form.
 */
export async function submitIssueReport(
  payload: GitHubIssuePayload,
): Promise<IssueSubmitResult> {
  const relayUrl = ISSUE_RELAY_URL.trim();
  if (relayUrl) {
    const relayResult = await tryRelaySubmit(relayUrl, payload);
    if (relayResult) {
      return relayResult;
    }
  }

  const safeBody = truncateForBrowserUrl(payload.body);
  const queryParts = [
    `title=${encodeURIComponent(payload.title)}`,
    `body=${encodeURIComponent(safeBody)}`,
  ];
  if (payload.labels.length > 0) {
    queryParts.push(`labels=${encodeURIComponent(payload.labels.join(','))}`);
  }

  const issueNewUrl = `https://github.com/${GITHUB_REPO}/issues/new?${queryParts.join('&')}`;
  await Linking.openURL(issueNewUrl);
  return { mode: 'browser' };
}
