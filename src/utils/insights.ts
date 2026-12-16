import { parseOrderDate, parseTimeMinutes } from './orderUtils';
export { parseOrderDate };

export type MealSlotId = '1' | '2' | '3' | '4';

export interface InsightOrderItem {
  name: string;
  quantity: number;
  total: number;
}

export interface InsightOrderRecord {
  orderId: string;
  date: string;
  time?: string;
  sname?: string;
  total: number;
  status: string;
  items?: InsightOrderItem[];
}

export interface TopItemSummary {
  name: string;
  quantity: number;
  spend: number;
}

export interface SlotSpendSummary {
  sessionId: MealSlotId;
  label: string;
  spend: number;
  orderCount: number;
}

export type BudgetPaceStatus = 'ON_TRACK' | 'OVER_PACE' | 'NO_BUDGET';

export interface SpendInsightsResult {
  weekTotal: number;
  weekOrderCount: number;
  monthTotal: number;
  monthOrderCount: number;
  avgDailySpend: number;
  dailyAllowance: number;
  paceStatus: BudgetPaceStatus;
  elapsedDaysInMonth: number;
  topItems: TopItemSummary[];
  bySlot: SlotSpendSummary[];
  totalSuccessOrders: number;
}

const SLOT_LABELS: Record<MealSlotId, string> = {
  '1': 'Breakfast',
  '2': 'Lunch',
  '3': 'Snacks',
  '4': 'Dinner',
};

/**
 * Infers the meal slot ('1'..'4') from order session name or order time.
 */
export function inferMealSlot(order: { sname?: string; time?: string }): MealSlotId {
  const sname = (order.sname || '').toLowerCase();
  if (sname.includes('breakfast')) return '1';
  if (sname.includes('lunch')) return '2';
  if (sname.includes('snack')) return '3';
  if (sname.includes('dinner')) return '4';

  const mins = parseTimeMinutes(order.time);
  if (mins !== null) {
    if (mins < 11 * 60) return '1'; // Before 11:00 -> Breakfast
    if (mins < 16 * 60) return '2'; // 11:00 - 15:59 -> Lunch
    if (mins < 18 * 60 + 45) return '3'; // 16:00 - 18:44 -> Snacks
    return '4'; // 18:45+ -> Dinner
  }

  return '2';
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function startOfMondayWeek(d: Date): Date {
  const sod = startOfDay(d);
  const day = sod.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  sod.setDate(sod.getDate() + diffToMonday);
  return sod;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeSpendInsights(params: {
  orders: readonly InsightOrderRecord[];
  now: Date;
  dailyAllowance: number;
}): SpendInsightsResult {
  const { orders, now, dailyAllowance } = params;
  const safeAllowance = Number.isFinite(dailyAllowance) && dailyAllowance > 0 ? round2(dailyAllowance) : 0;
  const elapsedDaysInMonth = Math.max(1, now.getDate());
  const weekStart = startOfMondayWeek(now);
  const todayEnd = startOfDay(now);
  todayEnd.setHours(23, 59, 59, 999);

  let weekTotal = 0;
  let weekOrderCount = 0;
  let monthTotal = 0;
  let monthOrderCount = 0;
  let totalSuccessOrders = 0;

  const slotTotals: Record<MealSlotId, { spend: number; orderCount: number }> = {
    '1': { spend: 0, orderCount: 0 },
    '2': { spend: 0, orderCount: 0 },
    '3': { spend: 0, orderCount: 0 },
    '4': { spend: 0, orderCount: 0 },
  };

  const itemAgg = new Map<string, TopItemSummary>();

  for (const order of orders) {
    const statusNorm = (order.status || '').trim().toLowerCase();
    if (
      statusNorm !== 'success' &&
      statusNorm !== 'paid' &&
      statusNorm !== 'completed' &&
      statusNorm !== 'delivered'
    ) {
      continue;
    }
    const total = Number(order.total);
    const amount = Number.isFinite(total) && total >= 0 ? total : 0;
    totalSuccessOrders += 1;

    const slot = inferMealSlot(order);
    slotTotals[slot].spend += amount;
    slotTotals[slot].orderCount += 1;

    const orderDate = parseOrderDate(order.date);
    if (orderDate) {
      if (orderDate.getFullYear() === now.getFullYear() && orderDate.getMonth() === now.getMonth()) {
        monthTotal += amount;
        monthOrderCount += 1;
      }
      if (orderDate.getTime() >= weekStart.getTime() && orderDate.getTime() <= todayEnd.getTime()) {
        weekTotal += amount;
        weekOrderCount += 1;
      }
    }

    if (Array.isArray(order.items)) {
      for (const item of order.items) {
        const cleanName = (item.name || '').trim();
        if (!cleanName) continue;
        const qty = Number(item.quantity);
        const safeQty = Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 0;
        const itemSpend = Number(item.total);
        const safeItemSpend = Number.isFinite(itemSpend) && itemSpend >= 0 ? itemSpend : 0;
        if (safeQty === 0) continue;

        const key = cleanName.toLowerCase();
        const existing = itemAgg.get(key);
        if (existing) {
          existing.quantity += safeQty;
          existing.spend += safeItemSpend;
        } else {
          itemAgg.set(key, { name: cleanName, quantity: safeQty, spend: safeItemSpend });
        }
      }
    }
  }

  const avgDailySpend = monthTotal > 0 ? round2(monthTotal / elapsedDaysInMonth) : 0;
  let paceStatus: BudgetPaceStatus = 'NO_BUDGET';
  if (safeAllowance > 0) {
    paceStatus = avgDailySpend <= safeAllowance ? 'ON_TRACK' : 'OVER_PACE';
  }

  const topItems = Array.from(itemAgg.values())
    .sort((a, b) => (b.quantity !== a.quantity ? b.quantity - a.quantity : b.spend - a.spend))
    .slice(0, 5)
    .map((it) => ({ ...it, spend: round2(it.spend) }));

  const bySlot: SlotSpendSummary[] = (['1', '2', '3', '4'] as const).map((id) => ({
    sessionId: id,
    label: SLOT_LABELS[id],
    spend: round2(slotTotals[id].spend),
    orderCount: slotTotals[id].orderCount,
  }));

  return {
    weekTotal: round2(weekTotal),
    weekOrderCount,
    monthTotal: round2(monthTotal),
    monthOrderCount,
    avgDailySpend,
    dailyAllowance: safeAllowance,
    paceStatus,
    elapsedDaysInMonth,
    topItems,
    bySlot,
    totalSuccessOrders,
  };
}

export interface BudgetRunwayResult {
  runwayDays: number | null;
  projectedSurplus: number | null;
  coversStay: boolean | null;
  summaryText: string;
}

/**
 * Estimates how many days the current wallet balance will last at the user's
 * current average daily spend, and whether it covers the remaining campus days.
 */
export function computeBudgetRunway(params: {
  walletBalance: number;
  avgDailySpend: number;
  remainingDays: number;
}): BudgetRunwayResult {
  const balance = Number.isFinite(params.walletBalance) && params.walletBalance > 0 ? params.walletBalance : 0;
  const avg = Number.isFinite(params.avgDailySpend) && params.avgDailySpend > 0 ? params.avgDailySpend : 0;
  const stayDays = Math.max(0, Math.floor(params.remainingDays || 0));

  if (avg <= 0) {
    return {
      runwayDays: null,
      projectedSurplus: null,
      coversStay: null,
      summaryText: 'No spend data this month yet to forecast balance runway.',
    };
  }

  const runwayDays = Math.floor(balance / avg);
  const projectedSurplus = round2(balance - avg * stayDays);
  const coversStay = projectedSurplus >= 0;

  if (stayDays === 0) {
    return {
      runwayDays,
      projectedSurplus,
      coversStay: true,
      summaryText: `At ₹${Math.round(avg)}/day, balance lasts ~${runwayDays} ${runwayDays === 1 ? 'day' : 'days'}.`,
    };
  }

  const shortByDays = Math.max(1, stayDays - runwayDays);
  const summaryText = coversStay
    ? `At ₹${Math.round(avg)}/day, balance lasts ~${runwayDays}d (covers ${stayDays}d left).`
    : `At ₹${Math.round(avg)}/day, balance lasts ~${runwayDays}d (~${shortByDays}d short of ${stayDays}d left).`;

  return {
    runwayDays,
    projectedSurplus,
    coversStay,
    summaryText,
  };
}
