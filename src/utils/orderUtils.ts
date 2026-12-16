export interface MappedOrderRecord {
  orderId: string;
  sname: string;
  date: string;
  time: string;
  total: number;
  status: string;
  cancelStatus: string;
}

/**
 * Parses a time string like "05:30 PM" or "17:30" into minutes since midnight.
 * Returns `null` when missing or invalid.
 */
export function parseTimeMinutes(raw?: string): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i);
  if (!match) return null;
  let hours = Number.parseInt(match[1], 10);
  const mins = Number.parseInt(match[2], 10);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === 'PM' && hours < 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

/**
 * Parses common Proodle order date strings (DD-MMM-YYYY, DD/MM/YYYY, YYYY-MM-DD, locale strings).
 */
const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export function parseOrderDate(raw: string): Date | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  // DD-MMM-YYYY or DD-MMM-YY (with optional trailing time, e.g. "12-Dec-2026 05:30 PM")
  const mmmMatch = trimmed.match(/^(\d{1,2})[-/\s]([A-Za-z]{3,})[-/\s](\d{2,4})/);
  if (mmmMatch) {
    const day = Number.parseInt(mmmMatch[1], 10);
    const month = MONTH_MAP[mmmMatch[2].slice(0, 3).toLowerCase()];
    const rawYear = Number.parseInt(mmmMatch[3], 10);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    if (month !== undefined && day >= 1 && day <= 31 && year >= 2000) {
      return new Date(year, month, day);
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (with optional trailing time)
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmyMatch) {
    const day = Number.parseInt(dmyMatch[1], 10);
    const month = Number.parseInt(dmyMatch[2], 10) - 1;
    const rawYear = Number.parseInt(dmyMatch[3], 10);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31 && year >= 2000) {
      return new Date(year, month, day);
    }
  }

  // YYYY-MM-DD
  const ymdMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    const year = Number.parseInt(ymdMatch[1], 10);
    const month = Number.parseInt(ymdMatch[2], 10) - 1;
    const day = Number.parseInt(ymdMatch[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31 && year >= 2000) {
      return new Date(year, month, day);
    }
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

const IST_OFFSET_MS = 330 * 60 * 1000;

export function isOrderFromTodayIST(order: { date: string }, now: Date): boolean {
  const parsed = parseOrderDate(order.date);
  if (!parsed) return false;
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return (
    parsed.getFullYear() === ist.getUTCFullYear() &&
    parsed.getMonth() === ist.getUTCMonth() &&
    parsed.getDate() === ist.getUTCDate()
  );
}

export function isUnredeemedOrderStatus(order: { status?: string; cancelStatus?: string }): boolean {
  const s = (order.status || '').trim().toLowerCase();
  const c = (order.cancelStatus || '').trim().toLowerCase();
  if (c === 'cancelled' || c === 'canceled' || c === 'y') return false;
  if (
    s === 'delivered' ||
    s === 'completed' ||
    s === 'open' ||
    s === 'failed' ||
    s === 'refunded'
  ) {
    return false;
  }
  return s === 'success' || s === 'paid';
}

export function isActiveOrder(
  order: { date: string; status?: string; cancelStatus?: string },
  now: Date,
): boolean {
  return isUnredeemedOrderStatus(order) && isOrderFromTodayIST(order, now);
}

/**
 * Returns true if an order status represents a completed/paid order.
 */
export function isSuccessOrderStatus(status?: string): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'success' || s === 'paid' || s === 'completed' || s === 'delivered';
}

/**
 * Normalizes a single raw Proodle `/api/GetOrderList` record into a typed order object.
 */
export function mapOrderRecord(raw: any): MappedOrderRecord {
  const order = raw ?? {};
  return {
    orderId: String(order.OrderId || order.OrderNumber || order.orderId || ''),
    sname: typeof order.sname === 'string' && order.sname.trim().length > 0 ? order.sname : 'Order',
    date: String(order.OrderDate || order.dtstr || order.date || ''),
    time: typeof order.OrderTime === 'string' ? order.OrderTime : String(order.time || ''),
    total: Number(order.NetAmount ?? order.ItemTotal ?? order.total ?? 0) || 0,
    status: String(order.Status || order.status || 'Unknown'),
    cancelStatus: String(order.CancelStatus || order.cancelStatus || ''),
  };
}

/**
 * Maps an unknown Proodle `/api/GetOrderList` payload into an array of normalized orders.
 */
export function mapOrders(res: unknown): MappedOrderRecord[] {
  if (!Array.isArray(res)) return [];
  return res.map(mapOrderRecord);
}
