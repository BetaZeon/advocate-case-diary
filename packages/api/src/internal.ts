/**
 * Internal helpers — NOT exported from the package.
 * All table/view/RPC access goes through an untyped view of the client so this package compiles
 * both against the placeholder `Database = any` and against real generated types (dynamic view
 * names and jsonb params would otherwise fight the generated types). Results are cast to the
 * hand-written contract types in @cms/shared.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RpcContract, RpcName } from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, toCmsError } from './errors';

// Default generic = untyped database.
type UntypedClient = SupabaseClient;

export function db(client: CmsClient): UntypedClient {
  return client as unknown as UntypedClient;
}

/** Drop keys whose value is `undefined` so Postgres parameter defaults apply. */
export function compact<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}

export async function callRpc<N extends RpcName>(
  client: CmsClient,
  name: N,
  args: RpcContract[N]['args'],
): Promise<RpcContract[N]['returns']> {
  let res: { data: unknown; error: unknown };
  try {
    res = await db(client).rpc(name, compact(args as Record<string, unknown>));
  } catch (e) {
    throw toCmsError(e);
  }
  if (res.error) throw toCmsError(res.error);
  return res.data as RpcContract[N]['returns'];
}

/** Await a PostgREST builder and unwrap `{ data, error, count }`. */
export async function run<T>(
  builder: PromiseLike<{ data: unknown; error: unknown; count?: number | null }>,
): Promise<{ data: T; count: number | null }> {
  let res: { data: unknown; error: unknown; count?: number | null };
  try {
    res = await builder;
  } catch (e) {
    throw toCmsError(e);
  }
  if (res.error) throw toCmsError(res.error);
  return { data: res.data as T, count: res.count ?? null };
}

/** Current user id from the locally stored session (no network round-trip). */
export async function requireUserId(client: CmsClient): Promise<string> {
  const { data, error } = await client.auth.getSession();
  if (error) throw toCmsError(error);
  const id = data.session?.user.id;
  if (!id) throw new CmsError('AUTH', 'You are not signed in.');
  return id;
}

/** RFC 4122 v4 UUID that works on web, Node and Hermes (React Native) without polyfills. */
export function uuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Strip characters that would break a PostgREST `or=(...)` / ilike filter. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()"'\\%*:]/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function pageRange(page = 1, pageSize = 25): { from: number; to: number; page: number; pageSize: number } {
  const p = Math.max(1, Math.floor(page));
  const s = Math.min(200, Math.max(1, Math.floor(pageSize)));
  return { from: (p - 1) * s, to: p * s - 1, page: p, pageSize: s };
}
