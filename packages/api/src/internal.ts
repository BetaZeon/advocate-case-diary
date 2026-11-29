/** Internal helpers — NOT exported from the package. */
import type { EngineArgs, EngineMethodName, EngineResult } from '@cms/shared';
import type { CmsClient } from './client';
import { toCmsError } from './errors';

/** Drop keys whose value is `undefined` (engine defaults apply; keeps JSON bodies minimal). */
export function compact<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}

/** client.call with undefined keys dropped and every error normalised to CmsError. */
export async function call<M extends EngineMethodName>(client: CmsClient, method: M, args: EngineArgs<M>): Promise<EngineResult<M>> {
  try {
    return await client.call(method, compact(args as Record<string, unknown>) as EngineArgs<M>);
  } catch (e) {
    throw toCmsError(e);
  }
}

export function pageRange(page = 1, pageSize = 25): { offset: number; page: number; pageSize: number } {
  const p = Math.max(1, Math.floor(page));
  const s = Math.min(200, Math.max(1, Math.floor(pageSize)));
  return { offset: (p - 1) * s, page: p, pageSize: s };
}

/** `file:///a/b%20c.pdf` → `/a/b c.pdf`; plain paths are returned unchanged. */
export function fileUriToPath(uri: string): string {
  if (!/^file:\/\//i.test(uri)) return uri;
  const raw = uri.replace(/^file:\/\//i, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function pathToFileUri(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  return `file://${encodeURI(path)}`;
}
