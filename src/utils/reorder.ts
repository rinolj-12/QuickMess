import { inferMealSlot, parseOrderDate, type MealSlotId } from './insights';
import { isSuccessOrderStatus, parseTimeMinutes } from './orderUtils';
import { getSlotCountdownStatus } from './schedule';

export interface ReorderHistoryOrder {
  orderId: string;
  sname?: string;
  date: string;
  time?: string;
  total: number;
  status: string;
  cancelStatus?: string;
}

export interface ReorderOrderItem {
  name: string;
  quantity: number;
  price?: number;
}

export interface ReorderLiveMenuItem {
  pid?: string;
  ides?: string;
  name?: string;
  stockQty?: number;
  rt?: number;
  price?: number;
  [key: string]: unknown;
}

export interface LastOrderForSlotResult {
  order: ReorderHistoryOrder;
  slotId: MealSlotId;
  relativeLabel: string;
}

export type ReorderAvailabilityStatus = 'in-stock' | 'partial' | 'out-of-stock';

export interface ReorderAvailabilityResult {
  status: ReorderAvailabilityStatus;
  availableItems: Array<{ orderItem: ReorderOrderItem; menuItem: ReorderLiveMenuItem }>;
  missingItems: ReorderOrderItem[];
}

const SLOT_LABELS: Record<MealSlotId, string> = {
  '1': 'Breakfast',
  '2': 'Lunch',
  '3': 'Snacks',
  '4': 'Dinner',
};

const IST_OFFSET_MS = 330 * 60 * 1000;

function toISTDateKey(date: Date): { year: number; month: number; day: number; key: string } {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, key };
}

function parseOrderSortTimestamp(order: { date: string; time?: string }): number {
  const parsed = parseOrderDate(order.date);
  if (!parsed) return 0;
  const mins = parseTimeMinutes(order.time) ?? 0;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 0, mins) - IST_OFFSET_MS;
}

function getRelativeSlotLabel(orderDateStr: string, slotId: MealSlotId, now: Date): string {
  const slotLabel = SLOT_LABELS[slotId];
  const parsed = parseOrderDate(orderDateStr);
  if (!parsed) return `Last ${slotLabel}`;

  const orderDayMs = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const nowIst = toISTDateKey(now);
  const todayDayMs = Date.UTC(nowIst.year, nowIst.month, nowIst.day);
  const diffDays = Math.round((todayDayMs - orderDayMs) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) return 'Earlier Today';
  if (diffDays === 1) return `Yesterday's ${slotLabel}`;
  return `Last ${slotLabel}`;
}

/**
 * Finds the most recent successful order belonging to `slotId` and returns
 * a friendly relative label (e.g. "Earlier Today", "Yesterday's Snacks", "Last Lunch").
 */
export function findLastOrderForSlot(
  orders: readonly ReorderHistoryOrder[],
  slotId: MealSlotId,
  now: Date,
): LastOrderForSlotResult | null {
  const matching = orders
    .filter((ord) => {
      return (
        isSuccessOrderStatus(ord.status) &&
        Boolean(ord.orderId) &&
        inferMealSlot({ sname: ord.sname, time: ord.time }) === slotId
      );
    })
    .sort((a, b) => parseOrderSortTimestamp(b) - parseOrderSortTimestamp(a));

  if (matching.length === 0) return null;
  const order = matching[0];
  return {
    order,
    slotId,
    relativeLabel: getRelativeSlotLabel(order.date, slotId, now),
  };
}

function isCancelledOrder(order: { status?: string; cancelStatus?: string }): boolean {
  const s = (order.status || '').trim().toLowerCase();
  const c = (order.cancelStatus || '').trim().toLowerCase();
  return (
    s.includes('cancel') ||
    s.includes('fail') ||
    s.includes('refund') ||
    c.includes('cancel') ||
    c.includes('refund')
  );
}

/**
 * Returns true if the user already has a valid/placed (non-cancelled/non-failed)
 * order for `slotId` on today's IST calendar date.
 */
export function hasOrderForSlotToday(
  orders: readonly ReorderHistoryOrder[],
  slotId: MealSlotId,
  now: Date,
): boolean {
  const todayIst = toISTDateKey(now);
  return orders.some((ord) => {
    if (!ord.orderId || isCancelledOrder(ord) || !isSuccessOrderStatus(ord.status)) return false;
    if (inferMealSlot({ sname: ord.sname, time: ord.time }) !== slotId) return false;
    const parsed = parseOrderDate(ord.date);
    if (!parsed) return false;
    return (
      parsed.getFullYear() === todayIst.year &&
      parsed.getMonth() === todayIst.month &&
      parsed.getDate() === todayIst.day
    );
  });
}

export interface SlotSuggestionVisibility {
  visible: boolean;
  isTomorrow: boolean;
  reason: 'open-unordered' | 'open-ordered' | 'upcoming' | 'closed' | 'tomorrow-breakfast';
}

/**
 * Determines whether the reorder suggestion card should show for `slotId`
 * at current IST time `now`:
 * - Closed/expired slots today are hidden.
 * - Currently open slot shows ONLY if not already ordered today.
 * - Upcoming slots today show so users can arm auto-order ahead of time.
 * - After Dinner closes for the day, tomorrow's Breakfast slot shows.
 */
export function getSlotSuggestionVisibility(
  slotId: MealSlotId,
  now: Date,
  orderedSlotToday: boolean,
): SlotSuggestionVisibility {
  const status = getSlotCountdownStatus(slotId, now);
  const dinnerStatus = getSlotCountdownStatus('4', now);

  if (status.state === 'open') {
    if (orderedSlotToday) {
      return { visible: false, isTomorrow: false, reason: 'open-ordered' };
    }
    return { visible: true, isTomorrow: false, reason: 'open-unordered' };
  }

  if (status.state === 'upcoming') {
    if (orderedSlotToday) {
      return { visible: false, isTomorrow: false, reason: 'open-ordered' };
    }
    return { visible: true, isTomorrow: false, reason: 'upcoming' };
  }

  // Closed today: after Dinner closes, preview tomorrow's Breakfast suggestion
  if (dinnerStatus.state === 'closed' && slotId === '1') {
    return { visible: true, isTomorrow: true, reason: 'tomorrow-breakfast' };
  }

  return { visible: false, isTomorrow: false, reason: 'closed' };
}

/**
 * Compares items from a past order against the live menu for the active slot.
 */
export function evaluateReorderAvailability(
  lastOrderItems: readonly ReorderOrderItem[],
  liveMenuItems: readonly ReorderLiveMenuItem[],
): ReorderAvailabilityResult {
  const availableItems: Array<{ orderItem: ReorderOrderItem; menuItem: ReorderLiveMenuItem }> = [];
  const missingItems: ReorderOrderItem[] = [];

  const menuByName = new Map<string, ReorderLiveMenuItem>();
  for (const menuItem of liveMenuItems) {
    const rawName = String(menuItem.ides ?? menuItem.name ?? '').trim().toLowerCase();
    if (!rawName) continue;
    const existing = menuByName.get(rawName);
    if (!existing || (Number(menuItem.stockQty ?? 0) > Number(existing.stockQty ?? 0))) {
      menuByName.set(rawName, menuItem);
    }
  }

  for (const orderItem of lastOrderItems) {
    const key = (orderItem.name || '').trim().toLowerCase();
    if (!key) continue;
    const matched = menuByName.get(key);
    const stock = matched ? Number(matched.stockQty ?? 0) : 0;
    if (matched && stock > 0) {
      availableItems.push({ orderItem, menuItem: matched });
    } else {
      missingItems.push(orderItem);
    }
  }

  let status: ReorderAvailabilityStatus = 'out-of-stock';
  if (availableItems.length > 0 && missingItems.length === 0) {
    status = 'in-stock';
  } else if (availableItems.length > 0 && missingItems.length > 0) {
    status = 'partial';
  }

  return {
    status,
    availableItems,
    missingItems,
  };
}
