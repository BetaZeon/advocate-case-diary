import { RPC_ERROR_CODES, parseRpcError, type RpcErrorCode } from '@cms/shared';
import { ZodError } from 'zod';

export type CmsErrorCode = RpcErrorCode | 'NETWORK' | 'AUTH' | 'STORAGE' | 'UNKNOWN';

/** Default user-facing message per code (used when the server gave no better text). */
export const CMS_ERROR_MESSAGES: Record<CmsErrorCode, string> = {
  INVALID_TRANSITION: 'This action is not allowed in the case’s current status. Refresh and try again.',
  NOT_FOUND: 'The requested record was not found. It may have been deleted.',
  VALIDATION: 'Some of the entered details are invalid. Please check and try again.',
  COMPANY_INACTIVE: 'The selected company is inactive. Activate it or choose another company.',
  DUPLICATE: 'A matching record already exists.',
  NETWORK: 'Could not reach the server. Check your internet connection and try again.',
  AUTH: 'Your session has expired or you are not authorised. Please sign in again.',
  STORAGE: 'The file could not be stored or retrieved. Please try again.',
  UNKNOWN: 'Something went wrong. Please try again.',
};

export interface CmsErrorOptions {
  detail?: string;
  /** Per-field validation messages keyed by field path (e.g. `case_title`), when code = VALIDATION. */
  fieldErrors?: Record<string, string[]>;
  /** Raw Postgres SQLSTATE / PostgREST code / HTTP status, if any. */
  sqlState?: string;
  cause?: unknown;
}

export class CmsError extends Error {
  readonly code: CmsErrorCode;
  /** Technical detail (server text without the code prefix). Safe to log; usually fine to show. */
  readonly detail: string;
  readonly fieldErrors?: Record<string, string[]>;
  readonly sqlState?: string;
  override readonly cause?: unknown;

  constructor(code: CmsErrorCode, message?: string, opts: CmsErrorOptions = {}) {
    super(message ?? CMS_ERROR_MESSAGES[code]);
    this.name = 'CmsError';
    this.code = code;
    this.detail = opts.detail ?? message ?? CMS_ERROR_MESSAGES[code];
    this.fieldErrors = opts.fieldErrors;
    this.sqlState = opts.sqlState;
    this.cause = opts.cause;
  }
}

export function isCmsError(e: unknown): e is CmsError {
  return e instanceof CmsError || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'CmsError');
}

function isRpcErrorCode(c: string | null): c is RpcErrorCode {
  return c !== null && (RPC_ERROR_CODES as readonly string[]).includes(c);
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Build a VALIDATION CmsError from a ZodError. */
export function fromZodError(e: ZodError, opts: { stripPrefix?: string } = {}): CmsError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of e.issues) {
    let key = issue.path.map(String).join('.') || '_';
    if (opts.stripPrefix && key.startsWith(`${opts.stripPrefix}.`)) key = key.slice(opts.stripPrefix.length + 1);
    (fieldErrors[key] ??= []).push(issue.message);
  }
  const first = e.issues[0];
  const detail = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input';
  return new CmsError('VALIDATION', first?.message ?? CMS_ERROR_MESSAGES.VALIDATION, { detail, fieldErrors, cause: e });
}

const NETWORK_RE = /failed to fetch|network request failed|networkerror|load failed|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|aborted/i;

/**
 * Normalise anything thrown/returned by supabase-js (PostgrestError, AuthError, StorageError,
 * Functions*Error, fetch TypeError, ZodError) into a CmsError.
 */
export function toCmsError(e: unknown): CmsError {
  if (e instanceof CmsError) return e;
  if (e instanceof ZodError) return fromZodError(e);
  if (typeof e === 'string') return toCmsError(new Error(e));
  if (typeof e !== 'object' || e === null) return new CmsError('UNKNOWN', undefined, { cause: e });

  const err = e as { name?: unknown; message?: unknown; code?: unknown; status?: unknown; details?: unknown; __isAuthError?: unknown; __isStorageError?: unknown };
  const name = typeof err.name === 'string' ? err.name : '';
  const message = typeof err.message === 'string' ? err.message : '';
  const code = typeof err.code === 'string' ? err.code : undefined;

  // Auth (auth-js marks its errors with __isAuthError)
  if (err.__isAuthError || name.startsWith('Auth')) {
    if (name === 'AuthRetryableFetchError' || NETWORK_RE.test(message)) {
      return new CmsError('NETWORK', undefined, { detail: message, cause: e });
    }
    const invalid = code === 'invalid_credentials' || /invalid login credentials/i.test(message);
    return new CmsError('AUTH', invalid ? 'Invalid email/mobile number or password.' : capitalize(message) || undefined, {
      detail: message,
      sqlState: code,
      cause: e,
    });
  }

  // Storage
  if (err.__isStorageError || name.startsWith('Storage')) {
    if (NETWORK_RE.test(message)) return new CmsError('NETWORK', undefined, { detail: message, cause: e });
    return new CmsError('STORAGE', undefined, { detail: message, cause: e });
  }

  // Edge functions
  if (name === 'FunctionsFetchError') return new CmsError('NETWORK', undefined, { detail: message, cause: e });
  if (name === 'FunctionsRelayError' || name === 'FunctionsHttpError') {
    return new CmsError('UNKNOWN', undefined, { detail: message, cause: e });
  }

  // PostgREST / Postgres
  const parsed = parseRpcError(message);
  if (isRpcErrorCode(parsed.code)) {
    return new CmsError(parsed.code, capitalize(parsed.detail) || CMS_ERROR_MESSAGES[parsed.code], {
      detail: parsed.detail,
      sqlState: code,
      cause: e,
    });
  }
  if (code) {
    const details = typeof err.details === 'string' ? err.details : message;
    switch (code) {
      case '23505':
        return new CmsError('DUPLICATE', undefined, { detail: details, sqlState: code, cause: e });
      case '23503':
        return new CmsError('VALIDATION', 'This record is linked to other records and cannot be changed or removed.', {
          detail: details,
          sqlState: code,
          cause: e,
        });
      case '23502':
      case '23514':
      case '22P02':
      case '22001':
      case '22007':
      case '22008':
        return new CmsError('VALIDATION', undefined, { detail: details, sqlState: code, cause: e });
      case '42501':
      case 'PGRST301':
      case 'PGRST302':
        return new CmsError('AUTH', undefined, { detail: details, sqlState: code, cause: e });
      case 'PGRST116':
        return new CmsError('NOT_FOUND', undefined, { detail: details, sqlState: code, cause: e });
      default:
        break;
    }
  }

  if (name === 'TypeError' || NETWORK_RE.test(message)) {
    if (NETWORK_RE.test(message)) return new CmsError('NETWORK', undefined, { detail: message, cause: e });
  }
  return new CmsError('UNKNOWN', undefined, { detail: message || 'Unknown error', sqlState: code, cause: e });
}

/** Parse with a zod schema, throwing a VALIDATION CmsError on failure. */
export function parseOrThrow<T>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: ZodError } },
  value: unknown,
  opts: { stripPrefix?: string } = {},
): T {
  const r = schema.safeParse(value);
  if (!r.success) throw fromZodError(r.error, opts);
  return r.data;
}
