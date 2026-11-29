/**
 * Router for the phone's /api (PHONE_HTTP in packages/shared/src/engine.ts, docs/PHONE_SERVER.md).
 * Transport-agnostic: the Kotlin NanoHTTPD module and apps/devserver both adapt their requests to HttpRequest.
 * Hermes-safe: no Node built-ins.
 */
import {
  HTTP_ALLOWED_METHODS,
  MAX_UPLOAD_BYTES,
  PHONE_SERVER_DEFAULTS,
  reportRequestSchema,
  type EngineErrorBody,
  type EngineErrorCode,
  type EngineMethodName,
} from '@cms/shared';
import type { PairingStore } from '../pairing/store';
import { randomToken } from '../pairing/crypto';
import { EngineError, isEngineError, type Engine, type Platform, type RandomBytes } from '../types';
import type { HttpRequest, HttpResponse } from './types';
import { contentDisposition, INLINE_SAFE_MIME, isAllowedHost, summarizeUserAgent, utf8Length } from './util';

export interface HttpHandlerOptions {
  engine: Engine;
  platform: Platform;
  pairing: PairingStore;
  appVersion: string;
  /** Dev only: allow this exact Origin with CORS (e.g. http://localhost:3000 for `next dev`). */
  devCorsOrigin?: string;
  randomBytes: RandomBytes;
  now?: () => Date;
  /** Size of an uploaded body file, when the adapter can tell (Content-Length is checked as well). */
  fileSize?: (path: string) => Promise<number>;
  /** Called with unexpected (non-EngineError) errors, e.g. for logging. Never sent to the client. */
  onError?: (err: unknown, req: HttpRequest) => void;
  /** Max long-poll wait in seconds (default 25). */
  maxWaitSeconds?: number;
}

export interface HttpHandler {
  handle(req: HttpRequest): Promise<HttpResponse>;
  /** Pending long-polls are resolved immediately (server shutdown). */
  close(): void;
}

export const ERROR_STATUS: Record<EngineErrorCode, number> = {
  VALIDATION: 400,
  INVALID_TRANSITION: 400,
  COMPANY_INACTIVE: 400,
  AUTH: 401,
  NOT_FOUND: 404,
  DUPLICATE: 409,
  TOO_MANY_ATTEMPTS: 429,
  STORAGE: 500,
  UNKNOWN: 500,
};

const ALLOWED = new Set<string>(HTTP_ALLOWED_METHODS);
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};
const JSON_TYPE = 'application/json; charset=utf-8';

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: EngineErrorCode,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

interface Ticket {
  document_id: string;
  download: boolean;
  expires: number;
}

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function createHttpHandler(opts: HttpHandlerOptions): HttpHandler {
  const { engine, platform, pairing } = opts;
  const now = opts.now ?? (() => new Date());
  const maxWait = opts.maxWaitSeconds ?? 25;
  const tickets = new Map<string, Ticket>();
  const pendingPolls = new Set<() => void>();

  const baseHeaders = (req: HttpRequest, isApi: boolean): Record<string, string> => {
    const h: Record<string, string> = { ...SECURITY_HEADERS };
    if (isApi) h['Cache-Control'] = 'no-store';
    const origin = req.headers['origin'];
    if (opts.devCorsOrigin && origin && origin === opts.devCorsOrigin) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Expose-Headers'] = 'Content-Disposition, Retry-After';
      h['Vary'] = 'Origin';
    }
    return h;
  };

  const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
    status,
    headers: { 'Content-Type': JSON_TYPE, ...headers },
    bodyText: JSON.stringify(body),
  });
  const ok = (data: unknown) => json(200, { data: data === undefined ? null : data });
  const errorBody = (code: EngineErrorCode, message: string, detail?: string): EngineErrorBody => ({
    error: { code, message, ...(detail ? { detail } : {}) },
  });

  const parseJson = (req: HttpRequest, emptyAs: unknown = {}): unknown => {
    const declared = Number(req.headers['content-length']);
    const text = req.bodyText ?? '';
    if ((Number.isFinite(declared) && declared > PHONE_SERVER_DEFAULTS.maxJsonBodyBytes) || utf8Length(text) > PHONE_SERVER_DEFAULTS.maxJsonBodyBytes) {
      throw new HttpError(413, 'VALIDATION', 'Request body is too large.');
    }
    if (!text.trim()) return emptyAs;
    try {
      return JSON.parse(text);
    } catch {
      throw new HttpError(400, 'VALIDATION', 'Request body must be valid JSON.');
    }
  };
  const parseObject = (req: HttpRequest): Record<string, unknown> => {
    const v = parseJson(req);
    if (!isPlainObject(v)) throw new HttpError(400, 'VALIDATION', 'Request body must be a JSON object.');
    return v;
  };

  const bearer = (req: HttpRequest): string | null => {
    const h = req.headers['authorization'];
    if (!h) return null;
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})\s*$/i.exec(h);
    return m ? m[1]! : null;
  };
  const requireAuth = (req: HttpRequest) => {
    const token = bearer(req);
    const device = token ? pairing.verify(token, req.remoteAddress || null) : null;
    if (!token || !device) {
      throw new HttpError(401, 'AUTH', 'Not paired or the session has expired. Pair this browser again.', {
        'WWW-Authenticate': 'Bearer',
      });
    }
    return { token, device };
  };

  const pruneTickets = () => {
    const t = now().getTime();
    for (const [k, v] of tickets) if (v.expires <= t) tickets.delete(k);
  };

  const reqString = (q: Record<string, string>, k: string): string => {
    const v = q[k];
    if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, 'VALIDATION', `${k} is required.`);
    return v.trim();
  };

  // ---- routes ---------------------------------------------------------------------------------------------------
  async function route(req: HttpRequest): Promise<HttpResponse> {
    const method = req.method.toUpperCase();
    const path = req.path;
    const want = (m: string) => {
      if (method !== m) throw new HttpError(405, 'NOT_FOUND', 'Method not allowed.', { Allow: m });
    };

    if (path === '/api/health') {
      want('GET');
      let advocate: string | null = null;
      try {
        advocate = (await engine.get_profile({} as never))?.full_name ?? null;
      } catch {
        advocate = null;
      }
      return ok({ app: 'case-diary', version: opts.appVersion, advocate });
    }

    if (path === '/api/pair') {
      want('POST');
      const body = parseObject(req);
      if (typeof body.code !== 'string' || !/^\s*\d{1,12}\s*$/.test(body.code)) {
        throw new HttpError(400, 'VALIDATION', 'Enter the 6-digit code shown on the phone.');
      }
      const name =
        typeof body.device_name === 'string' && body.device_name.trim() ? body.device_name : summarizeUserAgent(req.headers['user-agent']);
      const { token } = pairing.pair(body.code, name, req.remoteAddress || null);
      return ok({ token, idle_timeout_minutes: pairing.idleMinutes });
    }

    if (path === '/api/logout') {
      want('POST');
      const { token } = requireAuth(req);
      pairing.revoke(token);
      return ok(null);
    }

    if (path === '/api/session') {
      want('GET');
      const { device } = requireAuth(req);
      return ok({ device });
    }

    if (path.startsWith('/api/call/')) {
      const name = path.slice('/api/call/'.length);
      // Whitelist before auth would leak nothing useful either way; check auth first so probing needs a token.
      want('POST');
      requireAuth(req);
      if (!ALLOWED.has(name)) throw new HttpError(404, 'NOT_FOUND', 'Unknown method.');
      const args = parseObject(req);
      const result = await engine.call(name as EngineMethodName, args as never);
      return ok(result);
    }

    if (path === '/api/upload') {
      want('POST');
      requireAuth(req);
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) throw tooLarge();
      if (!req.bodyFilePath) throw new HttpError(400, 'VALIDATION', 'Upload body is missing.');
      if (opts.fileSize) {
        const size = await opts.fileSize(req.bodyFilePath);
        if (size > MAX_UPLOAD_BYTES) throw tooLarge();
        if (size === 0) throw new HttpError(400, 'VALIDATION', 'The file is empty.');
      }
      const q = req.query;
      const mime = q.mime_type?.trim();
      const result = await engine.addDocumentFromFile({
        case_id: reqString(q, 'case_id'),
        category_id: reqString(q, 'category_id'),
        file_name: reqString(q, 'file_name'),
        ...(mime ? { mime_type: mime } : {}),
        source_path: req.bodyFilePath,
        move: true,
      });
      return ok(result);
    }

    if (path === '/api/files/ticket') {
      want('POST');
      requireAuth(req);
      const body = parseObject(req);
      if (typeof body.document_id !== 'string' || !body.document_id.trim()) {
        throw new HttpError(400, 'VALIDATION', 'document_id is required.');
      }
      const document_id = body.document_id.trim();
      await engine.getDocumentFile(document_id); // NOT_FOUND / STORAGE before handing out a link
      pruneTickets();
      const ticket = randomToken(opts.randomBytes, 32);
      tickets.set(ticket, {
        document_id,
        download: body.download === true,
        expires: now().getTime() + PHONE_SERVER_DEFAULTS.fileTicketSeconds * 1000,
      });
      return ok({ url: `/api/files/${ticket}` });
    }

    if (path.startsWith('/api/files/')) {
      want('GET');
      const ticket = path.slice('/api/files/'.length);
      const t = tickets.get(ticket);
      if (!t || t.expires <= now().getTime()) {
        if (t) tickets.delete(ticket);
        throw new HttpError(404, 'NOT_FOUND', 'This file link has expired. Open the document again.');
      }
      const file = await engine.getDocumentFile(t.document_id);
      const mime = file.mime_type || 'application/octet-stream';
      const inline = !t.download && INLINE_SAFE_MIME.has(mime.toLowerCase());
      return {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', file.file_name),
          'Content-Length': String(file.size_bytes),
        },
        bodyFilePath: file.path,
      };
    }

    if (path === '/api/reports/export') {
      want('POST');
      requireAuth(req);
      const body = parseObject(req);
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(body)) if (v !== null && v !== '') clean[k] = v;
      const parsed = reportRequestSchema.safeParse(clean);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new HttpError(400, 'VALIDATION', issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid report request.');
      }
      for (const k of ['from', 'to'] as const) {
        const v = parsed.data[k];
        if (v && !isRealDate(v)) throw new HttpError(400, 'VALIDATION', `${k}: not a valid date (YYYY-MM-DD).`);
      }
      if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
        throw new HttpError(400, 'VALIDATION', 'From date must be on or before To date.');
      }
      const file = await engine.exportReport(parsed.data, platform);
      return {
        status: 200,
        headers: { 'Content-Type': file.mime_type, 'Content-Disposition': contentDisposition('attachment', file.file_name) },
        bodyFilePath: file.path,
        deleteFileAfter: true,
      };
    }

    if (path === '/api/changes') {
      want('GET');
      requireAuth(req);
      const sinceRaw = req.query.since;
      const since = sinceRaw === undefined || sinceRaw === '' ? -1 : Number(sinceRaw);
      if (!Number.isInteger(since) || since < -1) throw new HttpError(400, 'VALIDATION', 'since must be a non-negative integer.');
      const waitRaw = req.query.wait;
      const waitNum = waitRaw === undefined || waitRaw === '' ? maxWait : Number(waitRaw);
      if (!Number.isFinite(waitNum) || waitNum < 0) throw new HttpError(400, 'VALIDATION', 'wait must be a number of seconds.');
      const wait = Math.min(waitNum, maxWait);
      const version = await waitForChange(since, wait);
      return ok({ version });
    }

    throw new HttpError(404, 'NOT_FOUND', 'Not found.');
  }

  const tooLarge = () => new HttpError(413, 'VALIDATION', `File is larger than ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`);

  async function waitForChange(since: number, waitSeconds: number): Promise<number> {
    let current = await engine.get_change_version({} as never);
    if (current > since || waitSeconds <= 0) return current;
    return new Promise<number>((resolve) => {
      let done = false;
      const finish = (v: number) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsubscribe();
        pendingPolls.delete(flush);
        resolve(v);
      };
      const flush = () => finish(current);
      const unsubscribe = engine.onChange((v) => {
        if (typeof v === 'number' && v > current) current = v;
        if (current > since) finish(current);
      });
      const timer = setTimeout(async () => {
        try {
          current = Math.max(current, await engine.get_change_version({} as never));
        } catch {
          /* keep last known */
        }
        finish(current);
      }, waitSeconds * 1000);
      pendingPolls.add(flush);
    });
  }

  function toErrorResponse(e: unknown, req: HttpRequest): HttpResponse {
    if (e instanceof HttpError) return json(e.status, errorBody(e.code, e.message), e.headers);
    if (isEngineError(e)) {
      const err = e as EngineError;
      const status = ERROR_STATUS[err.code] ?? 500;
      const headers: Record<string, string> = {};
      if (err.code === 'TOO_MANY_ATTEMPTS') {
        const secs = Number(err.detail);
        headers['Retry-After'] = String(Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : 60);
      }
      if (err.code === 'AUTH') headers['WWW-Authenticate'] = 'Bearer';
      if (status === 500) opts.onError?.(e, req);
      return json(status, errorBody(err.code, err.message, err.detail), headers);
    }
    if (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'ZodError') {
      const issues = (e as { issues?: { path?: (string | number)[]; message?: string }[] }).issues ?? [];
      const first = issues[0];
      const msg = first?.message ? `${first.path?.length ? `${first.path.join('.')}: ` : ''}${first.message}` : 'Invalid input.';
      return json(400, errorBody('VALIDATION', msg));
    }
    opts.onError?.(e, req);
    return json(500, errorBody('UNKNOWN', 'Something went wrong on the phone. Please try again.'));
  }

  return {
    async handle(req) {
      const isApi = req.path === '/api' || req.path.startsWith('/api/');
      let res: HttpResponse;
      if (!isAllowedHost(req.headers['host'])) {
        res = json(421, errorBody('VALIDATION', 'Misdirected request: open the portal by the phone’s IP address.'));
      } else if (req.method.toUpperCase() === 'OPTIONS') {
        const origin = req.headers['origin'];
        if (opts.devCorsOrigin && origin === opts.devCorsOrigin) {
          res = {
            status: 204,
            headers: {
              'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type',
              'Access-Control-Max-Age': '600',
            },
          };
        } else {
          res = json(404, errorBody('NOT_FOUND', 'Not found.'));
        }
      } else if (!isApi) {
        res = json(404, errorBody('NOT_FOUND', 'Not found.'));
      } else {
        try {
          res = await route(req);
        } catch (e) {
          res = toErrorResponse(e, req);
        }
      }
      res.headers = { ...res.headers, ...baseHeaders(req, isApi) };
      return res;
    },
    close() {
      for (const f of [...pendingPolls]) f();
      tickets.clear();
    },
  };
}
