import { demoStore, isDemoMode } from '../stores/demoStore';

export type SessionId = '1' | '2' | '3' | '4';

export interface SessionDef {
  id: SessionId;
  name: string;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  /** Minutes shifted later on weekends (Saturday / Sunday IST). */
  weekendShiftMinutes: number;
}

export interface SessionWindow {
  /** Staff usually start entering items ~15 min before nominal start. */
  open: Date;
  /** Ordering window close time (trimmed 20 min on weekend Breakfast/Lunch). */
  deadline: Date;
  /** Nominal session end time. */
  end: Date;
}

export const IST_OFFSET_MS = 330 * 60 * 1000;
export const OPEN_LEAD_MS = 15 * 60 * 1000;
export const WEEKEND_END_TRIM_MS = 20 * 60 * 1000;
export const PICKUP_WARN_MS = 30 * 60 * 1000;

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const DAY_NAMES_UPPER = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

/**
 * Meal sessions (IST).
 * Weekend = Saturday/Sunday: Breakfast & Lunch shift +30 min and stop 20 min before end.
 */
export const SESSIONS: readonly SessionDef[] = [
  {
    id: '1',
    name: 'Breakfast',
    startHour: 7,
    startMinute: 0,
    endHour: 9,
    endMinute: 0,
    weekendShiftMinutes: 30,
  },
  {
    id: '2',
    name: 'Lunch',
    startHour: 12,
    startMinute: 0,
    endHour: 14,
    endMinute: 0,
    weekendShiftMinutes: 30,
  },
  {
    id: '3',
    name: 'Snacks',
    startHour: 17,
    startMinute: 0,
    endHour: 18,
    endMinute: 30,
    weekendShiftMinutes: 0,
  },
  {
    id: '4',
    name: 'Dinner',
    startHour: 19,
    startMinute: 0,
    endHour: 21,
    endMinute: 0,
    weekendShiftMinutes: 0,
  },
];

export function getSessionById(id: SessionId): SessionDef {
  return SESSIONS.find((s) => s.id === id) ?? SESSIONS[0];
}

function toISTShadow(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

/**
 * Builds an instant Date from IST calendar date and clock time.
 */
export function makeISTDate(
  year: number,
  monthZeroIndexed: number,
  dayOfMonth: number,
  hour: number,
  minute: number,
  second = 0,
): Date {
  return new Date(Date.UTC(year, monthZeroIndexed, dayOfMonth, hour, minute, second, 0) - IST_OFFSET_MS);
}

export function isWeekendIST(date: Date): boolean {
  const day = toISTShadow(date).getUTCDay();
  return day === 0 || day === 6;
}

export function getWindowOn(session: SessionDef, day: Date): SessionWindow {
  const ist = toISTShadow(day);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const dom = ist.getUTCDate();

  let startMs = makeISTDate(year, month, dom, session.startHour, session.startMinute).getTime();
  let endMs = makeISTDate(year, month, dom, session.endHour, session.endMinute).getTime();
  let deadlineMs = endMs;

  if (isWeekendIST(day) && session.weekendShiftMinutes > 0) {
    const shiftMs = session.weekendShiftMinutes * 60 * 1000;
    startMs += shiftMs;
    endMs += shiftMs;
    deadlineMs = endMs - WEEKEND_END_TRIM_MS;
  }

  return {
    open: new Date(startMs - OPEN_LEAD_MS),
    deadline: new Date(deadlineMs),
    end: new Date(endMs),
  };
}

/**
 * Picks the session running now, otherwise the next one today, falling back to Dinner.
 */
export function getDefaultSession(now: Date): SessionDef {
  const nowMs = now.getTime();
  for (const session of SESSIONS) {
    if (nowMs < getWindowOn(session, now).deadline.getTime()) {
      return session;
    }
  }
  return SESSIONS[SESSIONS.length - 1];
}

export type SlotCountdownState = 'upcoming' | 'open' | 'closed';

export interface SlotCountdownStatus {
  state: SlotCountdownState;
  label: string;
  urgent: boolean;
  minutesRemaining: number;
}

function formatDurationShort(totalMinutes: number): string {
  const mins = Math.max(0, Math.ceil(totalMinutes));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${rem}m`;
}

/**
 * Computes a live human-readable countdown label for a meal session in IST,
 * respecting weekend +30m shift and 20m pre-end trim.
 */
export function getSlotCountdownStatus(
  sessionId: SessionId,
  now: Date,
): SlotCountdownStatus {
  if (isDemoMode()) {
    return demoStore.getSlotCountdownStatus(sessionId);
  }
  const session = getSessionById(sessionId);
  const win = getWindowOn(session, now);
  const nowMs = now.getTime();
  const openMs = win.open.getTime();
  const deadlineMs = win.deadline.getTime();

  if (nowMs < openMs) {
    const mins = Math.max(1, Math.ceil((openMs - nowMs) / 60_000));
    return {
      state: 'upcoming',
      label: `Opens in ${formatDurationShort(mins)}`,
      urgent: false,
      minutesRemaining: mins,
    };
  }

  if (nowMs < deadlineMs) {
    const mins = Math.max(1, Math.ceil((deadlineMs - nowMs) / 60_000));
    return {
      state: 'open',
      label: `Closes in ${formatDurationShort(mins)}`,
      urgent: mins <= 20,
      minutesRemaining: mins,
    };
  }

  return {
    state: 'closed',
    label: 'Closed for today',
    urgent: false,
    minutesRemaining: 0,
  };
}

/** Formats a Date in IST as Proodle expects, e.g. "12-Dec-2026". */
export function formatISTDate(date: Date): string {
  const ist = toISTShadow(date);
  const d = ist.getUTCDate().toString().padStart(2, '0');
  const m = MONTH_NAMES[ist.getUTCMonth()];
  const y = ist.getUTCFullYear();
  return `${d}-${m}-${y}`;
}

export function getISTWeekdayUpper(date: Date): string {
  const ist = toISTShadow(date);
  return DAY_NAMES_UPPER[ist.getUTCDay()];
}

export function formatISTTimeHHMM(date: Date): string {
  const ist = toISTShadow(date);
  const hh = ist.getUTCHours().toString().padStart(2, '0');
  const mm = ist.getUTCMinutes().toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Computes remaining allowance days from `today` up to `customEndDay` (or end of month).
 */
export function calculateAllowanceRemainingDays(
  today: Date,
  includeToday: boolean,
  customEndDay?: number | null,
): { remainingDays: number; effectiveEndDay: number; daysInMonth: number } {
  const year = today.getFullYear();
  const month = today.getMonth();
  const currentDay = today.getDate();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const targetEndDay =
    customEndDay !== null && customEndDay !== undefined && Number.isFinite(customEndDay)
      ? Math.max(1, Math.min(Math.floor(customEndDay), daysInMonth))
      : daysInMonth;
  const remainingDays = Math.max(0, targetEndDay - currentDay + (includeToday ? 1 : 0));
  return { remainingDays, effectiveEndDay: targetEndDay, daysInMonth };
}
