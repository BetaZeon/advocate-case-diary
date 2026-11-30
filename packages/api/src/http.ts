/**
 * Browser transport: the web portal (served by the phone) calls the phone's engine over HTTP.
 * Protocol: PHONE_HTTP in @cms/shared (docs/PHONE_SERVER.md). Imports nothing from @cms/engine.
 */
import {
  HTTP_ALLOWED_METHODS,
  PHONE_SERVER_DEFAULTS,
  type EngineArgs,
  type EngineMethodName,
  type EngineResult,
  type PairedDevice,
  type ReportRequest,
  type UploadResult,
} from '@cms/shared';
import {
  createAuthStateStore,
  type AuthState,
  type CmsClient,
  type DocumentUrlOptions,
  type ExportedFile,
  type PairOptions,
  type PairResult,
  type TransportUploadParams,
} from './client';
import { CMS_ERROR_MESSAGES, CmsError, isCmsErrorCode, NETWORK_ERROR_MESSAGE, toCmsError, type CmsErrorCode } from './errors';

/** Synchronous key/value storage (sessionStorage, localStorage or an in-memory map). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface HttpClientOptions {
  /** API origin, e.g. 'http://192.168.43.1:8080' (dev: NEXT_PUBLIC_API_BASE). Default '' = same origin. */
  baseUrl?: string;
  /** Where an ordinary (this-session-only) token is kept. Default: sessionStorage when available, else memory. */
  storage?: KeyValueStorage;
  /** Where a remembered token ("Remember this laptop") is kept. Default: localStorage when available, else memory.
   *  On load the token is read from here first, then from `storage`. */
  persistentStorage?: KeyValueStorage;
  /** Storage key for the token. Default 'cms.phone.token'. */
  tokenKey?: string;
  /** Custom fetch (tests). Default globalThis.fetch. */
  fetch?: typeof fetch;
  /** XMLHttpRequest constructor used for uploads with progress. Default globalThis.XMLHttpRequest; null = always fetch. */
  XMLHttpRequest?: typeof XMLHttpRequest | null;
  /** Timeout of ordinary requests. Default 60 s. Uploads have no timeout. */
  requestTimeoutMs?: number;
  /** Long-poll wait sent to /api/changes (≤ 25). Default 25. */
  longPollSeconds?: number;
  /** Retry backoff of the changes loop after errors. Default 1 s doubling to 30 s. */
  backoff?: { initialMs?: number; maxMs?: number };
}

export interface ServerHealth {
  app: string;
  version: string;
  advocate: string | null;
}

export interface HttpCmsClient extends CmsClient {
  readonly kind: 'http';
  readonly baseUrl: string;
  /** GET /api/health (no auth): is a Case Diary phone answering at baseUrl? */
  health(): Promise<ServerHealth>;
  /** GET /api/session: the paired device record (AUTH when not paired). */
  session(): Promise<PairedDevice>;
  /** Absolute URL for an /api path (or an already absolute URL). */
  absoluteUrl(path: string): string;
}

const ALLOWED = new Set<string>(HTTP_ALLOWED_METHODS);
const DEFAULT_TOKEN_KEY = 'cms.phone.token';

function memoryStorage(): KeyValueStorage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function defaultStorage(kind: 'sessionStorage' | 'localStorage' = 'sessionStorage'): KeyValueStorage {
  try {
    const s = (globalThis as { sessionStorage?: KeyValueStorage; localStorage?: KeyValueStorage })[kind];
    if (s) {
      const probe = '__cms_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    }
  } catch {
    /* blocked storage (privacy mode / sandboxed iframe) */
  }
  return memoryStorage();
}

const STATUS_CODE: Record<number, CmsErrorCode> = {
  400: 'VALIDATION',
  401: 'AUTH',
  403: 'AUTH',
  404: 'NOT_FOUND',
  409: 'DUPLICATE',
  413: 'VALIDATION',
  429: 'TOO_MANY_ATTEMPTS',
};

/** CmsError from a non-2xx response (EngineErrorBody JSON when present). */
export function errorFromResponse(status: number, bodyText: string, retryAfter?: string | null): CmsError {
  const retryAfterSeconds = retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : undefined;
  let body: unknown;
  try {
    body = bodyText ? JSON.parse(bodyText) : undefined;
  } catch {
    body = undefined;
  }
  const err = (body as { error?: { code?: unknown; message?: unknown; detail?: unknown } } | undefined)?.error;
  if (err && typeof err === 'object' && isCmsErrorCode(err.code)) {
    const message = typeof err.message === 'string' && err.message ? err.message : undefined;
    const detail = typeof err.detail === 'string' && err.detail ? err.detail : undefined;
    return new CmsError(err.code, message, { detail, status, retryAfterSeconds });
  }
  if (status === 413) {
    return new CmsError('VALIDATION', 'The file is too large to upload.', { detail: `HTTP 413`, status });
  }
  if (status === 421) {
    return new CmsError('UNKNOWN', 'Open the web portal using the address shown on your phone.', { detail: 'HTTP 421 (host not allowed)', status });
  }
  const code = STATUS_CODE[status] ?? 'UNKNOWN';
  return new CmsError(code, CMS_ERROR_MESSAGES[code], { detail: `HTTP ${status}${bodyText ? `: ${bodyText.slice(0, 200)}` : ''}`, status, retryAfterSeconds });
}

function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || null;
}

function networkError(e: unknown, detail?: string): CmsError {
  return new CmsError('NETWORK', NETWORK_ERROR_MESSAGE, { detail: detail ?? (e instanceof Error ? e.message : String(e)), cause: e });
}

interface SendOptions {
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  auth?: boolean;
  signal?: AbortSignal;
  /** 0 = no timeout. */
  timeoutMs?: number;
}

export function createHttpClient(options: HttpClientOptions = {}): HttpCmsClient {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const storage = options.storage ?? defaultStorage('sessionStorage');
  const persistent = options.persistentStorage ?? defaultStorage('localStorage');
  const tokenKey = options.tokenKey ?? DEFAULT_TOKEN_KEY;
  // Cast: React Native's global fetch typing differs from lib.dom's (no URL input), which breaks the mobile typecheck.
  const doFetch = (options.fetch ?? ((input: RequestInfo, init?: RequestInit) => globalThis.fetch(input, init))) as typeof fetch;
  const Xhr = options.XMLHttpRequest === undefined ? (globalThis as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest : options.XMLHttpRequest;
  const requestTimeoutMs = options.requestTimeoutMs ?? 60_000;
  const longPollSeconds = Math.min(25, Math.max(0, options.longPollSeconds ?? 25));
  const backoffInitial = options.backoff?.initialMs ?? 1000;
  const backoffMax = options.backoff?.maxMs ?? 30_000;

  const get = (s: KeyValueStorage): string | null => {
    try {
      return s.getItem(tokenKey);
    } catch {
      return null;
    }
  };
  const remove = (s: KeyValueStorage) => {
    try {
      s.removeItem(tokenKey);
    } catch {
      /* ignore */
    }
  };
  /** Remembered token (localStorage) first, then this tab's session token. */
  const readToken = (): string | null => get(persistent) ?? get(storage);
  const isRemembered = () => persistent !== storage && !!get(persistent);
  /** null clears the token from BOTH storages. */
  const writeToken = (t: string | null, remember = false) => {
    if (!t) {
      remove(persistent);
      remove(storage);
      return;
    }
    const [target, other] = remember ? [persistent, storage] : [storage, persistent];
    try {
      target.setItem(tokenKey, t);
    } catch {
      /* ignore */
    }
    if (other !== target) remove(other);
  };

  const authState = createAuthStateStore(readToken() ? 'unknown' : 'unpaired');

  const unauthorized = () => {
    writeToken(null);
    authState.set('unpaired');
  };
  /** 401 handling: a remembered laptop that is only LOCKED keeps its token and waits for the PIN. */
  const onUnauthorized = (err: CmsError) => {
    if (err.detail === 'LOCKED' && readToken()) authState.set('locked');
    else unauthorized();
  };
  /** Any successful authenticated call proves the token works — except while locked (only unlock leaves 'locked'). */
  const onAuthOk = () => {
    if (authState.get() !== 'locked') authState.set('paired');
  };

  const absoluteUrl = (path: string): string => {
    if (/^https?:\/\//i.test(path)) return path;
    if (baseUrl) return `${baseUrl}${path}`;
    const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
    return origin && origin !== 'null' ? `${origin}${path}` : path;
  };

  const authHeaders = (needAuth: boolean): Record<string, string> => {
    if (!needAuth) return {};
    const token = readToken();
    if (!token) {
      unauthorized();
      throw new CmsError('AUTH', undefined, { detail: 'No pairing token stored' });
    }
    return { Authorization: `Bearer ${token}` };
  };

  /** fetch with auth, timeout and error mapping; resolves only for 2xx. */
  async function send(method: string, path: string, o: SendOptions = {}): Promise<Response> {
    const needAuth = o.auth ?? true;
    const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders(needAuth), ...o.headers };
    let body: BodyInit | undefined = o.body;
    if (o.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(o.json);
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timeoutMs = o.timeoutMs ?? requestTimeoutMs;
    const timer = controller && timeoutMs > 0 ? setTimeout(() => ((timedOut = true), controller.abort()), timeoutMs) : null;
    const onAbort = () => controller?.abort();
    if (o.signal) {
      if (o.signal.aborted) controller?.abort();
      else o.signal.addEventListener('abort', onAbort);
    }

    let res: Response;
    try {
      res = await doFetch(absoluteUrl(path), { method, headers, body, signal: controller?.signal, credentials: 'omit' });
    } catch (e) {
      if (timedOut) throw networkError(e, `Request timed out after ${timeoutMs} ms`);
      if (o.signal?.aborted) throw networkError(e, 'Request aborted');
      throw networkError(e);
    } finally {
      if (timer) clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
    }

    if (!res.ok) {
      let text = '';
      try {
        text = await res.text();
      } catch {
        /* ignore */
      }
      const err = errorFromResponse(res.status, text, res.headers.get('Retry-After'));
      if (res.status === 401 && needAuth) onUnauthorized(err);
      throw err;
    }
    if (needAuth) onAuthOk();
    return res;
  }

  async function sendJson<T>(method: string, path: string, o: SendOptions = {}): Promise<T> {
    const res = await send(method, path, o);
    let payload: { data?: unknown };
    try {
      payload = (await res.json()) as { data?: unknown };
    } catch (e) {
      throw new CmsError('UNKNOWN', undefined, { detail: `Invalid JSON from ${path}`, status: res.status, cause: e });
    }
    return (payload?.data ?? null) as T;
  }

  function xhrUpload(url: string, headers: Record<string, string>, body: Blob | ArrayBuffer | Uint8Array, onProgress?: (f: number) => void) {
    const XhrCtor = Xhr as typeof XMLHttpRequest;
    return new Promise<{ status: number; text: string; retryAfter: string | null }>((resolve, reject) => {
      const xhr = new XhrCtor();
      xhr.open('POST', url, true);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      if (onProgress && xhr.upload) {
        xhr.upload.onprogress = (ev: ProgressEvent) => {
          if (ev.lengthComputable && ev.total > 0) onProgress(Math.min(1, ev.loaded / ev.total));
        };
      }
      xhr.onload = () => resolve({ status: xhr.status, text: String(xhr.responseText ?? ''), retryAfter: xhr.getResponseHeader('Retry-After') });
      xhr.onerror = () => reject(networkError(new Error('XHR network error'), 'Upload failed: network error'));
      xhr.ontimeout = () => reject(networkError(new Error('XHR timeout'), 'Upload timed out'));
      xhr.onabort = () => reject(networkError(new Error('XHR aborted'), 'Upload aborted'));
      xhr.send(body as XMLHttpRequestBodyInit);
    });
  }

  async function uploadDocument(p: TransportUploadParams): Promise<UploadResult> {
    if (p.fileUri && p.body === undefined) {
      throw new CmsError('VALIDATION', 'Choose a file to upload.', { detail: 'fileUri uploads are only supported on the phone' });
    }
    if (p.body === undefined) throw new CmsError('VALIDATION', 'Choose a file to upload.', { detail: 'uploadDocument needs body' });
    const q = new URLSearchParams({ case_id: p.caseId, category_id: p.categoryId, file_name: p.fileName });
    if (p.mimeType) q.set('mime_type', p.mimeType);
    const path = `/api/upload?${q.toString()}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': p.mimeType || 'application/octet-stream',
      ...authHeaders(true),
    };

    p.onProgress?.(0);
    let result: UploadResult;
    if (Xhr) {
      const r = await xhrUpload(absoluteUrl(path), headers, p.body, p.onProgress);
      if (r.status < 200 || r.status >= 300) {
        const err = errorFromResponse(r.status, r.text, r.retryAfter);
        if (r.status === 401) onUnauthorized(err);
        throw err;
      }
      try {
        result = (JSON.parse(r.text) as { data: UploadResult }).data;
      } catch (e) {
        throw new CmsError('UNKNOWN', undefined, { detail: 'Invalid JSON from /api/upload', status: r.status, cause: e });
      }
      onAuthOk();
    } else {
      const { Authorization: _a, ...rest } = headers;
      result = await sendJson<UploadResult>('POST', path, { body: p.body as BodyInit, headers: rest, timeoutMs: 0 });
    }
    p.onProgress?.(1);
    return result;
  }

  function subscribeChanges(cb: (version: number) => void): () => void {
    let stopped = false;
    let controller: AbortController | null = null;
    let wake: (() => void) | null = null;
    let since: number | null = null;
    let delay = backoffInitial;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          wake = null;
          resolve();
        }, ms);
        wake = () => {
          clearTimeout(t);
          wake = null;
          resolve();
        };
      });

    const waitForPairing = () =>
      new Promise<void>((resolve) => {
        const unsub = authState.subscribe((s) => {
          if (s !== 'unpaired' && s !== 'locked') done();
        });
        const done = () => {
          unsub();
          wake = null;
          resolve();
        };
        wake = done;
        if (readToken() && authState.get() !== 'unpaired' && authState.get() !== 'locked') done();
      });

    const loop = async () => {
      while (!stopped) {
        if (!readToken() || authState.get() === 'unpaired' || authState.get() === 'locked') {
          await waitForPairing();
          continue;
        }
        try {
          if (since === null) {
            since = await sendJson<number>('POST', '/api/call/get_change_version', { json: {} });
          } else {
            controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const started = Date.now();
            const r = await sendJson<{ version: number }>('GET', `/api/changes?since=${since}&wait=${longPollSeconds}`, {
              signal: controller?.signal,
              timeoutMs: (longPollSeconds + 15) * 1000,
            });
            controller = null;
            if (stopped) return;
            const v = Number(r?.version);
            if (Number.isFinite(v) && v !== since) {
              since = v;
              try {
                cb(v);
              } catch {
                /* subscriber errors must not stop the loop */
              }
            } else if (Date.now() - started < 1000) {
              await sleep(backoffInitial); // server answered without waiting: avoid a hot loop
            }
          }
          delay = backoffInitial;
        } catch (e) {
          controller = null;
          if (stopped) return;
          if (toCmsError(e).code === 'AUTH') continue; // token cleared or locked → waitForPairing on next turn
          await sleep(delay);
          delay = Math.min(backoffMax, delay * 2);
        }
      }
    };
    void loop();

    return () => {
      stopped = true;
      controller?.abort();
      wake?.();
    };
  }

  const client: HttpCmsClient = {
    kind: 'http',
    baseUrl,
    absoluteUrl,

    async call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>> {
      if (!ALLOWED.has(method)) {
        throw new CmsError('NOT_FOUND', 'This action is only available in the phone app.', { detail: `method ${method} is not served over HTTP` });
      }
      return sendJson<EngineResult<M>>('POST', `/api/call/${encodeURIComponent(method)}`, { json: args ?? {} });
    },

    uploadDocument,

    async documentUrl(documentId: string, opts: DocumentUrlOptions = {}): Promise<string> {
      const r = await sendJson<{ url: string }>('POST', '/api/files/ticket', {
        json: { document_id: documentId, ...(opts.download ? { download: true } : {}) },
      });
      if (!r?.url) throw new CmsError('STORAGE', 'Could not create a download link.');
      return absoluteUrl(r.url);
    },

    async exportReport(req: ReportRequest): Promise<ExportedFile> {
      const res = await send('POST', '/api/reports/export', {
        json: req,
        headers: { Accept: '*/*' },
        timeoutMs: Math.max(requestTimeoutMs, 120_000),
      });
      const data = await res.arrayBuffer();
      const mimeType = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim() || 'application/octet-stream';
      const date = new Date().toISOString().slice(0, 10);
      const fileName = fileNameFromDisposition(res.headers.get('Content-Disposition')) ?? `${req.report}-${date}.${req.format}`;
      return { data, fileName, mimeType };
    },

    subscribeChanges,

    async health(): Promise<ServerHealth> {
      return sendJson<ServerHealth>('GET', '/api/health', { auth: false, timeoutMs: Math.min(requestTimeoutMs, 10_000) });
    },

    async session(): Promise<PairedDevice> {
      const r = await sendJson<{ device: PairedDevice }>('GET', '/api/session');
      return r.device;
    },

    auth: {
      getState: (): AuthState => authState.get(),
      subscribe: (cb) => authState.subscribe(cb),
      isPaired: () => !!readToken() && authState.get() !== 'unpaired',
      isRemembered,

      async pair(code: string, deviceNameOrOptions?: string | PairOptions, more?: PairOptions): Promise<PairResult> {
        const o: PairOptions =
          typeof deviceNameOrOptions === 'string' || deviceNameOrOptions === undefined
            ? { ...more, deviceName: deviceNameOrOptions ?? more?.deviceName }
            : { ...deviceNameOrOptions, ...more };
        const deviceName = o.deviceName;
        const clean = code.replace(/[\s-]+/g, '');
        const len = PHONE_SERVER_DEFAULTS.pairingCodeLength;
        if (!new RegExp(`^\\d{${len}}$`).test(clean)) {
          throw new CmsError('VALIDATION', `Enter the ${len}-digit code shown on your phone.`, { fieldErrors: { code: [`Enter the ${len}-digit code`] } });
        }
        const r = await sendJson<{ token: string; idle_timeout_minutes?: number; trusted_until?: string | null }>('POST', '/api/pair', {
          json: { code: clean, ...(deviceName?.trim() ? { device_name: deviceName.trim() } : {}), ...(o.remember ? { remember: true } : {}) },
          auth: false,
        });
        if (!r?.token) throw new CmsError('UNKNOWN', 'Pairing failed. Please try again.', { detail: 'no token in /api/pair response' });
        // Keep it across browser restarts only when the phone actually granted a remembered token.
        const remembered = !!o.remember && !!r.trusted_until;
        writeToken(r.token, remembered);
        authState.set('paired');
        return {
          idleTimeoutMinutes: r.idle_timeout_minutes ?? PHONE_SERVER_DEFAULTS.tokenIdleMinutes,
          ...(remembered ? { rememberedUntil: r.trusted_until! } : {}),
        };
      },

      async unlock(pin: string): Promise<void> {
        const clean = String(pin ?? '').replace(/\s+/g, '');
        if (!/^\d{4,12}$/.test(clean)) {
          throw new CmsError('VALIDATION', 'Enter your app PIN — the numbers you use to open Case Diary on your phone.', {
            fieldErrors: { pin: ['Enter your app PIN'] },
          });
        }
        await sendJson('POST', '/api/unlock', { json: { pin: clean } });
        authState.set('paired');
      },

      async lock(): Promise<void> {
        if (!readToken()) {
          unauthorized();
          return;
        }
        if (!isRemembered()) {
          await client.auth.logout();
          return;
        }
        try {
          await send('POST', '/api/lock', { json: {}, timeoutMs: 5000 });
        } catch {
          /* best effort: the phone locks it after its own idle timeout anyway */
        }
        if (readToken()) authState.set('locked');
      },

      async logout(): Promise<void> {
        if (readToken()) {
          try {
            await send('POST', '/api/logout', { json: {}, timeoutMs: 5000 });
          } catch {
            /* best effort: the token idles out on the phone anyway */
          }
        }
        unauthorized();
      },

      async checkSession(): Promise<AuthState> {
        if (!readToken()) {
          authState.set('unpaired');
          return 'unpaired';
        }
        const wasLocked = authState.get() === 'locked';
        try {
          await sendJson('GET', '/api/session');
          // The phone says the token is usable: this also ends a browser-only lock (e.g. another tab unlocked), but a
          // request that started before this tab locked must not undo the lock.
          if (wasLocked || authState.get() !== 'locked') authState.set('paired');
          return authState.get();
        } catch (e) {
          const err = toCmsError(e);
          if (err.code === 'AUTH') return authState.get() === 'locked' ? 'locked' : 'unpaired';
          throw err;
        }
      },
    },
  };
  return client;
}
