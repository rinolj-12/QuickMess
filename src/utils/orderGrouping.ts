import { parseOrderDate } from './insights';
import { isSuccessOrderStatus, parseTimeMinutes } from './orderUtils';

export interface GroupableOrder {
  orderId: string;
  date: string;
  time?: string;
  total: number;
  status: string;
  [key: string]: unknown;
}

export interface OrderDateSection<T extends GroupableOrder = GroupableOrder> {
  key: string;
  title: string;
  orderCount: number;
  totalSpend: number;
  data: T[];
}

const IST_OFFSET_MS = 330 * 60 * 1000;

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function getISTCalendarDate(date: Date): { year: number; month: number; day: number; weekday: number } {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    weekday: ist.getUTCDay(),
  };
}

function formatDateHeading(
  year: number,
  month: number,
  day: number,
  nowIst: { year: number; month: number; day: number },
): string {
  const dayUtcMs = Date.UTC(year, month, day);
  const todayUtcMs = Date.UTC(nowIst.year, nowIst.month, nowIst.day);
  const diffDays = Math.round((todayUtcMs - dayUtcMs) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';

  const weekday = new Date(dayUtcMs).getUTCDay();
  const base = `${SHORT_DAYS[weekday]}, ${day} ${SHORT_MONTHS[month]}`;
  return year !== nowIst.year ? `${base} ${year}` : base;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * Sorts orders newest-first and groups them by IST (Asia/Kolkata) calendar date,
 * producing `Today`, `Yesterday`, or `Thu, 10 Dec` (with year for previous years),
 * along with daily order count and successful spend total.
 */
export function groupOrdersByDate<T extends GroupableOrder>(
  orders: readonly T[],
  now: Date,
): OrderDateSection<T>[] {
  if (orders.length === 0) return [];

  const nowIst = getISTCalendarDate(now);
  const groups = new Map<
    string,
    {
      sortDayMs: number;
      title: string;
      items: Array<{ order: T; timeMins: number; index: number }>;
    }
  >();

  orders.forEach((order, index) => {
    const parsed = parseOrderDate(order.date);
    const timeMins = parseTimeMinutes(order.time) ?? 0;

    let key: string;
    let sortDayMs: number;
    let title: string;

    if (parsed) {
      const year = parsed.getFullYear();
      const month = parsed.getMonth();
      const day = parsed.getDate();
      key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      sortDayMs = Date.UTC(year, month, day);
      title = formatDateHeading(year, month, day, nowIst);
    } else {
      key = 'unknown-date';
      sortDayMs = -1;
      title = 'Earlier Orders';
    }

    const existing = groups.get(key);
    if (existing) {
      existing.items.push({ order, timeMins, index });
    } else {
      groups.set(key, {
        sortDayMs,
        title,
        items: [{ order, timeMins, index }],
      });
    }
  });

  return Array.from(groups.entries())
    .sort((a, b) => b[1].sortDayMs - a[1].sortDayMs)
    .map(([key, group]) => {
      const sortedOrders = group.items
        .sort((a, b) => (b.timeMins !== a.timeMins ? b.timeMins - a.timeMins : a.index - b.index))
        .map((entry) => entry.order);

      const totalSpend = sortedOrders.reduce((sum, ord) => {
        if (!isSuccessOrderStatus(ord.status)) {
          return sum;
        }
        const val = Number(ord.total);
        return sum + (Number.isFinite(val) && val >= 0 ? val : 0);
      }, 0);

      return {
        key,
        title: group.title,
        orderCount: sortedOrders.length,
        totalSpend: round2(totalSpend),
        data: sortedOrders,
      };
    });
}
