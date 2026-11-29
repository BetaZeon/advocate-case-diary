/** Shared formatting helpers for the XLSX and PDF renderers. Pure functions (unit-testable). */

export type ColumnType = 'text' | 'date' | 'number';
export interface ReportColumn { key: string; label: string; type: ColumnType }
export interface ReportData {
  title: string;
  generated_at: string;
  filters: { from: string | null; to: string | null; company_id: string | null; company_name: string | null };
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 330 * 60 * 1000;

/** 'YYYY-MM-DD' (or ISO timestamp prefix) → UTC-midnight Date, or null. */
export function parseDateOnly(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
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
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth(),
    da: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
  };
}

/** Timestamp → '29-Nov-2026 11:05 IST'. */
export function fmtDateTimeIST(ts: string | Date): string {
  const p = istParts(ts);
  return `${String(p.da).padStart(2, '0')}-${MONTHS[p.mo]}-${p.y} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')} IST`;
}

/** Today's date in IST as YYYY-MM-DD (used in the download file name). */
export function todayIST(now: Date = new Date()): string {
  const p = istParts(now);
  return `${p.y}-${String(p.mo + 1).padStart(2, '0')}-${String(p.da).padStart(2, '0')}`;
}

export function fmtNumber(v: unknown): string {
  if (v == null || v === '') return '';
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  return Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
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

/** Human-readable filter line, e.g. 'Period: 01-Jan-2026 to 31-Mar-2026 | Company: All companies'. */
export function filterLine(f: ReportData['filters']): string {
  let period: string;
  if (f.from && f.to) period = `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
  else if (f.from) period = `From ${fmtDate(f.from)}`;
  else if (f.to) period = `Up to ${fmtDate(f.to)}`;
  else period = 'All dates';
  return `Period (appointment date): ${period}  |  Company: ${f.company_name ?? 'All companies'}`;
}
