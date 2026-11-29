import { ENGINE_ERROR_CODES, parseRpcError, type EngineErrorCode } from '@cms/shared';
import { ZodError } from 'zod';

/** Engine error codes plus NETWORK (the web portal cannot reach the phone). */
export type CmsErrorCode = EngineErrorCode | 'NETWORK';

export const CMS_ERROR_CODES = [...ENGINE_ERROR_CODES, 'NETWORK'] as const satisfies readonly CmsErrorCode[];

export const NETWORK_ERROR_MESSAGE =
  'Cannot reach your phone. Check that the web portal is running and you are on the same network.';

/** Shown when pairing is locked after too many wrong codes. */
export const TOO_MANY_ATTEMPTS_MESSAGE = 'Too many wrong codes. Wait 5 minutes and use the new code shown on your phone.';

/** Default user-facing message per code (used when the engine gave no better text). */
export const CMS_ERROR_MESSAGES: Record<CmsErrorCode, string> = {
  INVALID_TRANSITION: 'This action is not allowed in the case’s current status. Refresh and try again.',
  NOT_FOUND: 'The requested record was not found. It may have been deleted.',
  VALIDATION: 'Some of the entered details are invalid. Please check and try again.',
  COMPANY_INACTIVE: 'The selected company is inactive. Activate it or choose another company.',
  DUPLICATE: 'A matching record already exists.',
  AUTH: 'This browser is not paired with your phone, or the session has expired. Pair again.',
  TOO_MANY_ATTEMPTS: TOO_MANY_ATTEMPTS_MESSAGE,
  STORAGE: 'The file could not be stored or retrieved. Please try again.',
  UNKNOWN: 'Something went wrong. Please try again.',
  NETWORK: NETWORK_ERROR_MESSAGE,
};

export interface CmsErrorOptions {
  detail?: string;
  /** Per-field validation messages keyed by field path (e.g. `case_title`), when code = VALIDATION. */
  fieldErrors?: Record<string, string[]>;
  /** HTTP status of the failed request (http client only). */
  status?: number;
  /** Seconds from a 429 Retry-After header (pairing lockout). */
  retryAfterSeconds?: number;
  cause?: unknown;
}

export class CmsError extends Error {
  readonly code: CmsErrorCode;
  /** Technical detail (engine detail, or the message when there is none). Safe to log; usually fine to show. */
  readonly detail: string;
  readonly fieldErrors?: Record<string, string[]>;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  override readonly cause?: unknown;

  constructor(code: CmsErrorCode, message?: string, opts: CmsErrorOptions = {}) {
    super(message || CMS_ERROR_MESSAGES[code]);
    this.name = 'CmsError';
    this.code = code;
    this.detail = opts.detail ?? (message || CMS_ERROR_MESSAGES[code]);
    this.fieldErrors = opts.fieldErrors;
    this.status = opts.status;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.cause = opts.cause;
  }
}

export function isCmsError(e: unknown): e is CmsError {
  return e instanceof CmsError || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'CmsError');
}

export function isCmsErrorCode(c: unknown): c is CmsErrorCode {
  return typeof c === 'string' && (CMS_ERROR_CODES as readonly string[]).includes(c);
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

const NETWORK_RE =
  /failed to fetch|network request failed|networkerror|network error|load failed|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT/i;

type ErrorLike = { name?: unknown; message?: unknown; code?: unknown; detail?: unknown; status?: unknown; error?: unknown };

/**
 * Normalise anything thrown by a transport into a CmsError:
 *  - CmsError (returned as is), ZodError (VALIDATION with fieldErrors)
 *  - EngineError (or any `{ code, message, detail? }` with a known code) — same code/message/detail
 *  - EngineErrorBody JSON `{ error: { code, message, detail? } }`
 *  - fetch/XHR network failures (TypeError 'Failed to fetch' etc.) and AbortError → NETWORK
 *  - strings 'CODE: detail' → that code
 *  - anything else → UNKNOWN
 */
export function toCmsError(e: unknown): CmsError {
  if (e instanceof CmsError) return e;
  if (e instanceof ZodError) return fromZodError(e);
  if (typeof e === 'string') {
    const p = parseRpcError(e);
    if (isCmsErrorCode(p.code)) return new CmsError(p.code, p.detail, { detail: p.detail });
    return new CmsError('UNKNOWN', undefined, { detail: e });
  }
  if (typeof e !== 'object' || e === null) return new CmsError('UNKNOWN', undefined, { detail: String(e), cause: e });

  const err = e as ErrorLike;
  if (err.name === 'CmsError' && isCmsErrorCode(err.code)) {
    const message = typeof err.message === 'string' ? err.message : undefined;
    return new CmsError(err.code, message, { detail: typeof err.detail === 'string' ? err.detail : undefined, cause: e });
  }

  // EngineErrorBody: { error: { code, message, detail? } }
  if (typeof err.error === 'object' && err.error !== null && !(err.error instanceof Error)) {
    const inner = err.error as ErrorLike;
    if (isCmsErrorCode(inner.code)) {
      const status = typeof err.status === 'number' ? err.status : undefined;
      return engineShaped(inner, e, status);
    }
  }

  const name = typeof err.name === 'string' ? err.name : '';
  const message = typeof err.message === 'string' ? err.message : '';

  // EngineError (instance or serialised) and other { code, message } objects with a known code.
  if (isCmsErrorCode(err.code)) return engineShaped(err, e);

  if (name === 'AbortError' || name === 'TimeoutError') {
    return new CmsError('NETWORK', undefined, { detail: message || 'The request was aborted or timed out.', cause: e });
  }
  if (NETWORK_RE.test(message)) return new CmsError('NETWORK', undefined, { detail: message, cause: e });

  const parsed = parseRpcError(message);
  if (isCmsErrorCode(parsed.code)) return new CmsError(parsed.code, parsed.detail, { detail: parsed.detail, cause: e });

  return new CmsError('UNKNOWN', undefined, { detail: message || 'Unknown error', cause: e });
}

function engineShaped(err: ErrorLike, cause: unknown, status?: number): CmsError {
  const code = err.code as CmsErrorCode;
  const message = typeof err.message === 'string' && err.message ? err.message : undefined;
  const detail = typeof err.detail === 'string' && err.detail ? err.detail : undefined;
  return new CmsError(code, message, { detail, status, cause });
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
