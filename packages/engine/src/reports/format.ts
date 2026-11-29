/**
 * Formatting helpers shared by the XLSX and HTML report renderers. Ported from
 * supabase/functions/export-report/format.ts. Pure functions, Hermes-safe (no Intl dependence for dates).
 */
import type { ReportData } from '@cms/shared';

export type ReportColumn = ReportData['columns'][number];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 330 * 60 * 1000;

/** 'YYYY-MM-DD' (or ISO timestamp prefix) → UTC-midnight Date, or null. */
export function parseDateOnly(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const da = Number(m[3]);
  const d = new Date(Date.UTC(y, mo, da));
  if (Number.isNaN(d.getTime()) || d.getUTCMonth() !== mo || d.getUTCDate() !== da) return null;
  return d;
}

/** 'YYYY-MM-DD' → '05-Mar-2026'. Non-dates are returned as-is. */
export function fmtDate(v: unknown): string {
  const d = parseDateOnly(v);
  if (!d) return v == null ? '' : String(v);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

function istParts(ts: string | Date) {
  const t = (typeof ts === 'string' ? new Date(ts) : ts).getTime();
  const d = new Date((Number.isNaN(t) ? Date.now() : t) + IST_OFFSET_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), da: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

/** Timestamp → '29-Nov-2026 11:05 IST'. */
export function fmtDateTimeIST(ts: string | Date): string {
  const p = istParts(ts);
  return `${String(p.da).padStart(2, '0')}-${MONTHS[p.mo]}-${p.y} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')} IST`;
}

/** Date in IST as YYYY-MM-DD (used in file names). */
export function todayIST(now: string | Date = new Date()): string {
  const p = istParts(now);
  return `${p.y}-${String(p.mo + 1).padStart(2, '0')}-${String(p.da).padStart(2, '0')}`;
}

/** Indian digit grouping (12,34,567.89) without relying on Intl (Hermes builds may lack full ICU). */
export function fmtNumber(v: unknown): string {
  const n = toNumber(v);
  if (n === null) return v == null ? '' : String(v);
  const neg = n < 0;
  const abs = Math.abs(n);
  const fixed = Number.isInteger(abs) ? String(abs) : (Math.round(abs * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  const [int, frac] = fixed.split('.') as [string, string | undefined];
  let grouped = int;
  if (int.length > 3) {
    const last3 = int.slice(-3);
    const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }
  return `${neg ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}

export function toNumber(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Display string for any cell according to its column type. */
export function displayCell(col: ReportColumn, v: unknown): string {
  if (v == null) return '';
  if (col.type === 'date') return fmtDate(v);
  if (col.type === 'number') return fmtNumber(v);
  return String(v);
}

/** Human-readable filter line, e.g. 'Period (appointment date): 01-Jan-2026 to 31-Mar-2026  |  Company: All companies'. */
export function filterLine(f: ReportData['filters']): string {
  let period: string;
  if (f.from && f.to) period = `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
  else if (f.from) period = `From ${fmtDate(f.from)}`;
  else if (f.to) period = `Up to ${fmtDate(f.to)}`;
  else period = 'All dates';
  return `Period (appointment date): ${period}  |  Company: ${f.company_name ?? 'All companies'}`;
}
