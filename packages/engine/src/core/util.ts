import type { ZodError, ZodTypeAny, z } from 'zod';
import type { EngineErrorCode } from '@cms/shared';
import { EngineError } from '../types';

/** RFC 4122 v4 UUID. Uses globalThis.crypto.getRandomValues when present, else Math.random (Hermes-safe). */
export function randomUuid(): string {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  const b = new Uint8Array(16);
  let filled = false;
  if (c?.getRandomValues) {
    try {
      c.getRandomValues(b);
      filled = true;
    } catch {
      filled = false;
    }
  }
  if (!filled) for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function fail(code: EngineErrorCode, message: string, detail?: string): never {
  throw new EngineError(code, message, detail);
}

/** `nullif(btrim(p), '')` */
export function clean(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** Canonical lower-case hyphenated uuid, or null when not a uuid (Postgres `::uuid` cast). */
export function parseUuid(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/^\{|\}$/g, '');
  if (!UUID_RE.test(s)) return null;
  const h = s.replace(/-/g, '').toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function zodToEngineError(e: ZodError, stripPrefix?: string): EngineError {
  const first = e.issues[0];
  let path = first ? first.path.map(String).join('.') : '';
  if (stripPrefix && path.startsWith(`${stripPrefix}.`)) path = path.slice(stripPrefix.length + 1);
  const detail = first ? `${path || 'input'}: ${first.message}` : 'Invalid input';
  return new EngineError('VALIDATION', first?.message ?? 'Invalid input', detail);
}

/** Parse with a zod schema, throwing EngineError('VALIDATION') (message = first issue, detail = `path: message`). */
export function parseOrThrow<S extends ZodTypeAny>(schema: S, value: unknown, stripPrefix?: string): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw zodToEngineError(r.error, stripPrefix);
  return r.data;
}

/** Strip characters that the old PostgREST search could not carry (packages/api sanitizeSearch). */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()"'\\%*:]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function pageRange(page?: number, pageSize?: number, defaultSize = 25): { offset: number; page: number; pageSize: number } {
  const p = Math.max(1, Math.floor(Number.isFinite(page) ? (page as number) : 1));
  const s = Math.min(200, Math.max(1, Math.floor(Number.isFinite(pageSize) ? (pageSize as number) : defaultSize)));
  return { offset: (p - 1) * s, page: p, pageSize: s };
}

export function paged<T>(rows: T[], total: number, page: number, pageSize: number) {
  return { rows, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Case-insensitive, code-point based string comparison used for ORDER BY on text. */
export function compareText(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
