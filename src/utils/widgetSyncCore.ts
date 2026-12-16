import { type SessionId } from './schedule';

export interface WidgetSyncInput {
  dailyAllowance?: number | string;
  walletBalance?: number | string;
  slotStatusText?: string;
  activeSessionId?: SessionId;
  privacyMode?: boolean;
}

export interface WidgetSnapshotState {
  dailyAllowance?: number | string;
  walletBalance?: number | string;
  slotStatusText: string;
  activeSessionId: SessionId;
  privacyMode: boolean;
}

export interface FormattedWidgetPayload {
  dailyAllowanceText: string;
  walletBalanceText: string;
  slotStatusText: string;
  signature: string;
}

export const INITIAL_WIDGET_SNAPSHOT: WidgetSnapshotState = {
  slotStatusText: 'Ready',
  activeSessionId: '2',
  privacyMode: false,
};

/**
 * Merges a partial widget update into the existing snapshot so balance/allowance
 * and slot status updates never clobber each other's fields.
 */
export function mergeWidgetSnapshot(
  prev: WidgetSnapshotState,
  patch: WidgetSyncInput,
): WidgetSnapshotState {
  return {
    dailyAllowance: patch.dailyAllowance !== undefined ? patch.dailyAllowance : prev.dailyAllowance,
    walletBalance: patch.walletBalance !== undefined ? patch.walletBalance : prev.walletBalance,
    slotStatusText: patch.slotStatusText !== undefined ? patch.slotStatusText : prev.slotStatusText,
    activeSessionId: patch.activeSessionId !== undefined ? patch.activeSessionId : prev.activeSessionId,
    privacyMode: patch.privacyMode !== undefined ? patch.privacyMode : prev.privacyMode,
  };
}

/**
 * Formats a merged widget snapshot into display strings and a deduplication signature.
 */
export function formatWidgetSnapshot(state: WidgetSnapshotState): FormattedWidgetPayload {
  const allowanceNum =
    state.dailyAllowance === undefined
      ? Number.NaN
      : typeof state.dailyAllowance === 'number'
        ? state.dailyAllowance
        : Number.parseFloat(String(state.dailyAllowance).replace(/[^0-9.-]/g, ''));
  const dailyAllowanceText = state.privacyMode
    ? '₹••• / day'
    : Number.isFinite(allowanceNum) && allowanceNum >= 0
      ? `₹${Math.round(allowanceNum)} / day`
      : 'Tap to sync';

  const balNum =
    state.walletBalance === undefined
      ? Number.NaN
      : typeof state.walletBalance === 'number'
        ? state.walletBalance
        : Number.parseFloat(String(state.walletBalance).replace(/[^0-9.-]/g, ''));
  const walletBalanceText = state.privacyMode
    ? 'Bal: ₹••••'
    : Number.isFinite(balNum) && balNum >= 0
      ? `Bal: ₹${Math.round(balNum).toLocaleString('en-IN')}`
      : 'Bal: —';

  const slotStatusText = state.slotStatusText || 'Ready';

  return {
    dailyAllowanceText,
    walletBalanceText,
    slotStatusText,
    signature: `${dailyAllowanceText}|${walletBalanceText}|${slotStatusText}`,
  };
}
