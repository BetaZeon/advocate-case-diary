/**
 * IST (Asia/Kolkata, fixed +05:30, no DST) calendar helpers. Pure arithmetic on UTC fields, so they do not depend
 * on the device time zone or on Intl (Hermes-safe).
 */
export const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

function toDate(v: Date | string | number): Date {
  return v instanceof Date ? v : new Date(v);
}

/** IST calendar date (YYYY-MM-DD) of an instant. */
export function istDate(v: Date | string | number): string {
  const d = new Date(toDate(v).getTime() + IST_OFFSET_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Today's IST calendar date. */
export function todayIst(now: Date = new Date()): string {
  return istDate(now);
}

/** IST calendar year of an instant. */
export function istYear(v: Date | string | number): number {
  return new Date(toDate(v).getTime() + IST_OFFSET_MS).getUTCFullYear();
}

function dateUtcMs(date: string): number {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** a - b in whole days for two YYYY-MM-DD dates (Postgres `date - date`). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dateUtcMs(a) - dateUtcMs(b)) / DAY_MS);
}

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  const d = new Date(dateUtcMs(date) + n * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The UTC instant (ISO string) of 00:00 IST on the given date. */
export function istMidnightUtc(date: string): string {
  return new Date(dateUtcMs(date) - IST_OFFSET_MS).toISOString();
}

/** `to_char(ts at time zone 'Asia/Kolkata', 'DD Mon YYYY')`, e.g. '05 Mar 2026'. */
export function formatIstDate(v: Date | string | number): string {
  const d = new Date(toDate(v).getTime() + IST_OFFSET_MS);
  return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** `to_char(date, 'Mon YYYY')` for a YYYY-MM-DD date, e.g. 'Mar 2026'. */
export function formatMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return `${MONTHS[m - 1]} ${y}`;
}

/** True when s is a real calendar date in YYYY-MM-DD form. */
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
