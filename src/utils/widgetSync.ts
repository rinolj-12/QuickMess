import { Platform } from 'react-native';
import { updateWidgetState } from '../../modules/quickmess-native';
import { formatISTTimeHHMM } from './schedule';
import {
  formatWidgetSnapshot,
  INITIAL_WIDGET_SNAPSHOT,
  mergeWidgetSnapshot,
  type WidgetSnapshotState,
  type WidgetSyncInput,
} from './widgetSyncCore';

export {
  formatWidgetSnapshot,
  INITIAL_WIDGET_SNAPSHOT,
  mergeWidgetSnapshot,
  type FormattedWidgetPayload,
  type WidgetSnapshotState,
  type WidgetSyncInput,
} from './widgetSyncCore';

function formatShortUpdatedTime(date: Date = new Date()): string {
  return formatISTTimeHHMM(date);
}

let currentWidgetSnapshot: WidgetSnapshotState = { ...INITIAL_WIDGET_SNAPSHOT };
let lastWidgetSignature = '';

/**
 * Merges a partial QuickMess widget update into the single in-memory snapshot
 * and pushes formatted state to the native Android Home Screen Widget.
 * Safe no-op on web/unsupported platforms.
 */
export async function syncQuickMessWidget(input: WidgetSyncInput): Promise<void> {
  currentWidgetSnapshot = mergeWidgetSnapshot(currentWidgetSnapshot, input);
  if (Platform.OS !== 'android') return;

  try {
    const formatted = formatWidgetSnapshot(currentWidgetSnapshot);
    if (formatted.signature === lastWidgetSignature) {
      return;
    }
    lastWidgetSignature = formatted.signature;

    await updateWidgetState(
      formatted.dailyAllowanceText,
      formatted.walletBalanceText,
      formatted.slotStatusText,
      `Updated ${formatShortUpdatedTime()}`,
    );
  } catch {
    // Non-fatal: widget updates must never crash app flows
  }
}
