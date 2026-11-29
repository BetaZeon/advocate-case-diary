import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HTTP_ALLOWED_METHODS, MAX_UPLOAD_BYTES } from '@cms/shared';
import { createPairingStore } from '../../pairing/store';
import { EngineError, type Platform } from '../../types';
import { createHttpHandler, type HttpHandler } from '../handler';
import type { HttpRequest, HttpResponse } from '../types';
import { contentDisposition, isAllowedHost, summarizeUserAgent } from '../util';
import { memoryDb, rng, stubEngine, type StubEngine } from './helpers';

const platform: Platform = { writeTempFile: async (n) => `/tmp/${n}` };
let clockMs = new Date('2026-11-29T05:00:00Z').getTime();
const now = () => new Date(clockMs);

function setup(opts: { devCorsOrigin?: string; engine?: StubEngine; fileSize?: (p: string) => Promise<number>; onError?: () => void } = {}) {
  const engine = opts.engine ?? stubEngine();
  const pairing = createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '123456', now });
  const handler = createHttpHandler({
    engine,
    platform,
    pairing,
    appVersion: '1.2.3',
    randomBytes: rng,
    now,
    devCorsOrigin: opts.devCorsOrigin,
    fileSize: opts.fileSize,
    onError: opts.onError,
  });
  return { engine, pairing, handler };
}

function req(method: string, path: string, init: Partial<HttpRequest> & { body?: unknown; token?: string } = {}): HttpRequest {
  const headers: Record<string, string> = { host: '192.168.43.1:8080', ...(init.headers ?? {}) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  return {
    method,
    path,
    query: init.query ?? {},
    headers,
    remoteAddress: init.remoteAddress ?? '192.168.43.20',
    bodyText: init.bodyText ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    bodyFilePath: init.bodyFilePath,
  };
}

const body = (r: HttpResponse) => JSON.parse(r.bodyText ?? 'null');

async function paired(handler: HttpHandler) {
  const r = await handler.handle(req('POST', '/api/pair', { body: { code: '123456', device_name: 'Test' } }));
  expect(r.status).toBe(200);
  return body(r).data.token as string;
}

function expectSecurityHeaders(r: HttpResponse) {
  expect(r.headers['X-Content-Type-Options']).toBe('nosniff');
  expect(r.headers['Referrer-Policy']).toBe('no-referrer');
  expect(r.headers['X-Frame-Options']).toBe('DENY');
  expect(r.headers['Cache-Control']).toBe('no-store');
}

beforeEach(() => {
  clockMs = new Date('2026-11-29T05:00:00Z').getTime();
});

describe('util', () => {
  it('host check', () => {
    for (const h of ['192.168.43.1', '192.168.43.1:8080', '10.0.0.1:65535', 'localhost', 'localhost:8787', 'phone.local', 'my-phone.local:80', 'LOCALHOST']) {
      expect(isAllowedHost(h), h).toBe(true);
    }
    for (const h of [undefined, '', 'evil.com', 'evil.com:8080', '192.168.1.256', '01.2.3.4', 'localhost:99999', '[::1]:8080', 'a.local.evil.com', 'phone.local.', '1.2.3.4.5', '-x.local', 'local']) {
      expect(isAllowedHost(h), String(h)).toBe(false);
    }
  });
  it('content disposition (RFC 5987)', () => {
    expect(contentDisposition('attachment', 'a.pdf')).toBe(`attachment; filename="a.pdf"; filename*=UTF-8''a.pdf`);
    expect(contentDisposition('inline', 'नोटिस "x"; (1).pdf')).toBe(
      `inline; filename="_____ _x__ (1).pdf"; filename*=UTF-8''%E0%A4%A8%E0%A5%8B%E0%A4%9F%E0%A4%BF%E0%A4%B8%20%22x%22%3B%20%281%29.pdf`,
    );
    expect(contentDisposition('attachment', '../\r\nx.pdf')).toBe(`attachment; filename=".._x.pdf"; filename*=UTF-8''.._x.pdf`);
  });
  it('user agent summary', () => {
    expect(summarizeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36')).toBe(
      'Chrome on Windows',
    );
    expect(summarizeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe(
      'Safari on macOS',
    );
    expect(summarizeUserAgent(undefined)).toBe('Browser');
  });
});

describe('host, headers, CORS', () => {
  it('421 for a foreign Host, with security headers', async () => {
    const { handler } = setup();
    const r = await handler.handle(req('GET', '/api/health', { headers: { host: 'attacker.example:8080' } }));
    expect(r.status).toBe(421);
    expectSecurityHeaders(r);
    const r2 = await handler.handle({ ...req('GET', '/api/health'), headers: {} });
    expect(r2.status).toBe(421);
  });

  it('unknown /api path → 404; non-api path → 404 without no-store', async () => {
    const { handler } = setup();
    const r = await handler.handle(req('GET', '/api/nope'));
    expect(r.status).toBe(404);
    expect(body(r).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(r);
    const r2 = await handler.handle(req('GET', '/index.html'));
    expect(r2.status).toBe(404);
    expect(r2.headers['Cache-Control']).toBeUndefined();
    expect(r2.headers['X-Frame-Options']).toBe('DENY');
  });

  it('no CORS headers unless devCorsOrigin matches', async () => {
    const { handler } = setup();
    const r = await handler.handle(req('GET', '/api/health', { headers: { origin: 'http://localhost:3000' } }));
    expect(r.headers['Access-Control-Allow-Origin']).toBeUndefined();
    const pre = await handler.handle(req('OPTIONS', '/api/call/get_case', { headers: { origin: 'http://localhost:3000' } }));
    expect(pre.status).toBe(404);
    expect(pre.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('CORS with matching devCorsOrigin, incl. preflight', async () => {
    const { handler } = setup({ devCorsOrigin: 'http://localhost:3000' });
    const pre = await handler.handle(
      req('OPTIONS', '/api/call/get_case', {
        headers: { host: 'localhost:8787', origin: 'http://localhost:3000', 'access-control-request-headers': 'authorization,content-type' },
      }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    expect(pre.headers['Access-Control-Allow-Headers']).toMatch(/Authorization/);
    expect(pre.headers['Access-Control-Allow-Methods']).toMatch(/POST/);
    expect(pre.headers['Vary']).toBe('Origin');
    const r = await handler.handle(req('GET', '/api/health', { headers: { origin: 'http://localhost:3000' } }));
    expect(r.headers['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    expect(r.headers['Access-Control-Expose-Headers']).toMatch(/Content-Disposition/);
    const other = await handler.handle(req('GET', '/api/health', { headers: { origin: 'http://evil.example' } }));
    expect(other.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('wrong HTTP method → 405', async () => {
    const { handler } = setup();
    const r = await handler.handle(req('POST', '/api/health'));
    expect(r.status).toBe(405);
    expect(r.headers.Allow).toBe('GET');
  });
});

describe('health / pair / session / logout', () => {
  it('health needs no auth', async () => {
    const { handler } = setup();
    const r = await handler.handle(req('GET', '/api/health'));
    expect(r.status).toBe(200);
    expect(body(r)).toEqual({ data: { app: 'case-diary', version: '1.2.3', advocate: 'Adv. Test' } });
    expect(r.headers['Content-Type']).toMatch(/application\/json/);
    expectSecurityHeaders(r);
  });

  it('health survives a profile error', async () => {
    const { handler } = setup({ engine: stubEngine({ get_profile: async () => { throw new Error('x'); } }) });
    expect(body(await handler.handle(req('GET', '/api/health'))).data.advocate).toBeNull();
  });

  it('pair → token, session → device, logout revokes', async () => {
    const { handler, pairing } = setup();
    const r = await handler.handle(req('POST', '/api/pair', { body: { code: '123456' }, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537' } }));
    expect(r.status).toBe(200);
    const { token, idle_timeout_minutes } = body(r).data;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(idle_timeout_minutes).toBe(30);
    expect(pairing.listDevices()[0]!.name).toBe('Chrome on Windows');
    const s = await handler.handle(req('GET', '/api/session', { token }));
    expect(s.status).toBe(200);
    expect(body(s).data.device).toMatchObject({ name: 'Chrome on Windows', last_ip: '192.168.43.20' });
    const out = await handler.handle(req('POST', '/api/logout', { token }));
    expect(out.status).toBe(200);
    expect(body(out)).toEqual({ data: null });
    const s2 = await handler.handle(req('GET', '/api/session', { token }));
    expect(s2.status).toBe(401);
    expect(body(s2).error.code).toBe('AUTH');
    expect(s2.headers['WWW-Authenticate']).toBe('Bearer');
  });

  it('pair: wrong code 401, malformed 400, bad JSON 400, lockout 429 with Retry-After', async () => {
    const { handler } = setup();
    const wrong = await handler.handle(req('POST', '/api/pair', { body: { code: '000000' } }));
    expect(wrong.status).toBe(401);
    expect(body(wrong).error).toEqual({ code: 'AUTH', message: 'Wrong pairing code.' });
    expect((await handler.handle(req('POST', '/api/pair', { body: { code: 123456 } }))).status).toBe(400);
    expect((await handler.handle(req('POST', '/api/pair', { body: [] }))).status).toBe(400);
    const bad = await handler.handle(req('POST', '/api/pair', { bodyText: '{"code":' }));
    expect(bad.status).toBe(400);
    expect(body(bad).error.code).toBe('VALIDATION');
    for (let i = 0; i < 3; i++) await handler.handle(req('POST', '/api/pair', { body: { code: '000000' } }));
    const locked = await handler.handle(req('POST', '/api/pair', { body: { code: '000000' } }));
    expect(locked.status).toBe(429);
    expect(body(locked).error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(locked.headers['Retry-After']).toBe('300');
    const right = await handler.handle(req('POST', '/api/pair', { body: { code: '123456' } }));
    expect(right.status).toBe(429);
    clockMs += 5 * 60_000 + 1;
    expect((await handler.handle(req('POST', '/api/pair', { body: { code: '123456' } }))).status).toBe(200);
  });

  it('auth: missing, malformed, unknown and idle-expired tokens → 401', async () => {
    const { handler } = setup();
    expect((await handler.handle(req('GET', '/api/session'))).status).toBe(401);
    expect((await handler.handle(req('GET', '/api/session', { headers: { authorization: 'Basic abc' } }))).status).toBe(401);
    expect((await handler.handle(req('GET', '/api/session', { token: 'A'.repeat(43) }))).status).toBe(401);
    const token = await paired(handler);
    clockMs += 31 * 60_000;
    expect((await handler.handle(req('GET', '/api/session', { token }))).status).toBe(401);
  });
});

describe('/api/call', () => {
  it('requires auth', async () => {
    const { handler, engine } = setup();
    const r = await handler.handle(req('POST', '/api/call/get_dashboard', { body: {} }));
    expect(r.status).toBe(401);
    expect(engine.calls).toHaveLength(0);
  });

  it('calls every whitelisted method with the JSON args', async () => {
    const { handler, engine } = setup({ engine: stubEngine({ get_dashboard: async () => ({ total: 3 }) }) });
    const token = await paired(handler);
    for (const m of HTTP_ALLOWED_METHODS) {
      const r = await handler.handle(req('POST', `/api/call/${m}`, { token, body: { a: 1 } }));
      expect(r.status, m).toBe(200);
    }
    expect(engine.calls.map((c) => c.method)).toEqual([...HTTP_ALLOWED_METHODS]);
    const d = await handler.handle(req('POST', '/api/call/get_dashboard', { token }));
    expect(body(d)).toEqual({ data: { total: 3 } });
    expect(engine.calls.at(-1)!.args).toEqual({}); // empty body → {}
  });

  it('undefined result → data null', async () => {
    const { handler } = setup({ engine: stubEngine({ archive_case: async () => undefined }) });
    const token = await paired(handler);
    expect(body(await handler.handle(req('POST', '/api/call/archive_case', { token, body: {} })))).toEqual({ data: null });
  });

  it('non-whitelisted methods → 404 and never reach the engine', async () => {
    const { handler, engine } = setup();
    const token = await paired(handler);
    for (const m of ['runDailyJobs', 'snapshotDatabase', 'seedDemo', 'close', 'call', 'set_profile_phone', 'register_document', '__proto__', 'constructor', 'toString', 'list_queue/../x', '']) {
      const r = await handler.handle(req('POST', `/api/call/${m}`, { token, body: {} }));
      expect(r.status, m).toBe(404);
      expect(body(r).error.code).toBe('NOT_FOUND');
    }
    expect(engine.calls).toHaveLength(0);
  });

  it('bodies: non-object 400, malformed 400, >1 MB 413', async () => {
    const { handler } = setup();
    const token = await paired(handler);
    expect((await handler.handle(req('POST', '/api/call/get_case', { token, bodyText: '[1]' }))).status).toBe(400);
    expect((await handler.handle(req('POST', '/api/call/get_case', { token, bodyText: '"x"' }))).status).toBe(400);
    expect((await handler.handle(req('POST', '/api/call/get_case', { token, bodyText: '{x' }))).status).toBe(400);
    const big = JSON.stringify({ s: 'x'.repeat(1024 * 1024) });
    const r = await handler.handle(req('POST', '/api/call/get_case', { token, bodyText: big }));
    expect(r.status).toBe(413);
    // multibyte: 400k Devanagari chars = 1.2 MB in UTF-8
    const r2 = await handler.handle(req('POST', '/api/call/get_case', { token, bodyText: JSON.stringify({ s: 'न'.repeat(400_000) }) }));
    expect(r2.status).toBe(413);
    const r3 = await handler.handle(req('POST', '/api/call/get_case', { token, body: {}, headers: { 'content-length': String(2 * 1024 * 1024) } }));
    expect(r3.status).toBe(413);
  });

  it('maps EngineError codes to statuses', async () => {
    const cases: [string, number][] = [
      ['VALIDATION', 400],
      ['INVALID_TRANSITION', 400],
      ['COMPANY_INACTIVE', 400],
      ['AUTH', 401],
      ['NOT_FOUND', 404],
      ['DUPLICATE', 409],
      ['TOO_MANY_ATTEMPTS', 429],
      ['STORAGE', 500],
      ['UNKNOWN', 500],
    ];
    for (const [code, status] of cases) {
      const { handler } = setup({
        engine: stubEngine({
          get_case: async () => {
            throw new EngineError(code as never, `msg ${code}`, code === 'TOO_MANY_ATTEMPTS' ? '42' : undefined);
          },
        }),
      });
      const token = await paired(handler);
      const r = await handler.handle(req('POST', '/api/call/get_case', { token, body: { id: 'x' } }));
      expect(r.status, code).toBe(status);
      expect(body(r).error.code).toBe(code);
      expect(body(r).error.message).toBe(`msg ${code}`);
      if (code === 'TOO_MANY_ATTEMPTS') expect(r.headers['Retry-After']).toBe('42');
    }
  });

  it('EngineError detail is passed through; plain-object EngineError (name check) works', async () => {
    const { handler } = setup({
      engine: stubEngine({
        create_case: async () => {
          throw Object.assign(new Error('Possible duplicate.'), { name: 'EngineError', code: 'DUPLICATE', detail: 'CMS-2026-00001' });
        },
      }),
    });
    const token = await paired(handler);
    const r = await handler.handle(req('POST', '/api/call/create_case', { token, body: {} }));
    expect(r.status).toBe(409);
    expect(body(r)).toEqual({ error: { code: 'DUPLICATE', message: 'Possible duplicate.', detail: 'CMS-2026-00001' } });
  });

  it('ZodError → 400 VALIDATION', async () => {
    const { z } = await import('zod');
    const { handler } = setup({ engine: stubEngine({ update_settings: async (a: unknown) => z.object({ n: z.number() }).parse(a) }) });
    const token = await paired(handler);
    const r = await handler.handle(req('POST', '/api/call/update_settings', { token, body: { n: 'x' } }));
    expect(r.status).toBe(400);
    expect(body(r).error.code).toBe('VALIDATION');
    expect(body(r).error.message).toMatch(/^n: /);
  });

  it('unknown errors → 500 UNKNOWN, generic message, no stack, onError called', async () => {
    const onError = vi.fn();
    const { handler } = setup({
      onError,
      engine: stubEngine({
        get_case: async () => {
          throw new TypeError('secret internal path /data/x.db');
        },
      }),
    });
    const token = await paired(handler);
    const r = await handler.handle(req('POST', '/api/call/get_case', { token, body: {} }));
    expect(r.status).toBe(500);
    expect(body(r).error.code).toBe('UNKNOWN');
    expect(r.bodyText).not.toContain('secret');
    expect(r.bodyText).not.toContain('at ');
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('/api/upload', () => {
  it('requires auth', async () => {
    const { handler } = setup();
    expect((await handler.handle(req('POST', '/api/upload', { bodyFilePath: '/tmp/u', query: { case_id: 'c', category_id: 'k', file_name: 'a.pdf' } }))).status).toBe(401);
  });

  it('passes the file to engine.addDocumentFromFile with move:true', async () => {
    const { handler, engine } = setup({ fileSize: async () => 10 });
    const token = await paired(handler);
    const r = await handler.handle(
      req('POST', '/api/upload', { token, bodyFilePath: '/tmp/u1', query: { case_id: 'c1', category_id: 'k1', file_name: 'a.pdf', mime_type: 'application/pdf' } }),
    );
    expect(r.status).toBe(200);
    expect(body(r).data.document_id).toBe('doc-new');
    expect(engine.calls.at(-1)).toEqual({
      method: 'addDocumentFromFile',
      args: { case_id: 'c1', category_id: 'k1', file_name: 'a.pdf', mime_type: 'application/pdf', source_path: '/tmp/u1', move: true },
    });
    // mime_type optional
    await handler.handle(req('POST', '/api/upload', { token, bodyFilePath: '/tmp/u2', query: { case_id: 'c1', category_id: 'k1', file_name: 'b.png' } }));
    expect(engine.calls.at(-1)!.args).not.toHaveProperty('mime_type');
  });

  it('validation: missing params / body → 400', async () => {
    const { handler } = setup();
    const token = await paired(handler);
    expect((await handler.handle(req('POST', '/api/upload', { token, bodyFilePath: '/tmp/u', query: { case_id: 'c', category_id: 'k' } }))).status).toBe(400);
    expect((await handler.handle(req('POST', '/api/upload', { token, query: { case_id: 'c', category_id: 'k', file_name: 'a.pdf' } }))).status).toBe(400);
  });

  it('too large → 413 (Content-Length or file size)', async () => {
    const { handler, engine } = setup({ fileSize: async (p) => (p === '/tmp/big' ? MAX_UPLOAD_BYTES + 1 : 5) });
    const token = await paired(handler);
    const q = { case_id: 'c', category_id: 'k', file_name: 'a.pdf' };
    const r1 = await handler.handle(req('POST', '/api/upload', { token, bodyFilePath: '/tmp/x', query: q, headers: { 'content-length': String(MAX_UPLOAD_BYTES + 1) } }));
    expect(r1.status).toBe(413);
    const r2 = await handler.handle(req('POST', '/api/upload', { token, bodyFilePath: '/tmp/big', query: q }));
    expect(r2.status).toBe(413);
    expect(body(r2).error.message).toMatch(/25 MB/);
    expect(engine.calls.filter((c) => c.method === 'addDocumentFromFile')).toHaveLength(0);
  });
});

describe('file tickets', () => {
  it('ticket → inline file with RFC 5987 name; download flag → attachment; no auth on GET', async () => {
    const { handler } = setup();
    const token = await paired(handler);
    const t = await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'doc-1' } }));
    expect(t.status).toBe(200);
    const url: string = body(t).data.url;
    expect(url).toMatch(/^\/api\/files\/[A-Za-z0-9_-]{43}$/);
    const f = await handler.handle(req('GET', url));
    expect(f.status).toBe(200);
    expect(f.bodyFilePath).toBe('/tmp/doc-1.pdf');
    expect(f.deleteFileAfter).toBeFalsy();
    expect(f.headers['Content-Type']).toBe('application/pdf');
    expect(f.headers['Content-Length']).toBe('1234');
    expect(f.headers['Content-Disposition']).toMatch(/^inline; filename="_____ report\.pdf"; filename\*=UTF-8''%E0%A4%A8/);
    expectSecurityHeaders(f);
    const t2 = await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'doc-1', download: true } }));
    const f2 = await handler.handle(req('GET', body(t2).data.url));
    expect(f2.headers['Content-Disposition']).toMatch(/^attachment;/);
  });

  it('non inline-safe MIME types are always attachments', async () => {
    const { handler } = setup({
      engine: stubEngine({
        getDocumentFile: async () => ({ path: '/tmp/x.html', file_name: 'x.html', mime_type: 'text/html', size_bytes: 1 }),
      }),
    });
    const token = await paired(handler);
    const t = await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'any' } }));
    const f = await handler.handle(req('GET', body(t).data.url));
    expect(f.headers['Content-Disposition']).toMatch(/^attachment;/);
  });

  it('ticket expires after 5 minutes; unknown tickets 404; ticket needs auth and an existing document', async () => {
    const { handler } = setup();
    const token = await paired(handler);
    expect((await handler.handle(req('POST', '/api/files/ticket', { body: { document_id: 'doc-1' } }))).status).toBe(401);
    expect((await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'missing' } }))).status).toBe(404);
    expect((await handler.handle(req('POST', '/api/files/ticket', { token, body: {} }))).status).toBe(400);
    const url = body(await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'doc-1' } }))).data.url;
    clockMs += 299_000;
    expect((await handler.handle(req('GET', url))).status).toBe(200);
    clockMs += 2_000;
    const r = await handler.handle(req('GET', url));
    expect(r.status).toBe(404);
    expect(body(r).error.code).toBe('NOT_FOUND');
    expect((await handler.handle(req('GET', '/api/files/' + 'A'.repeat(43)))).status).toBe(404);
  });
});

describe('/api/reports/export', () => {
  it('exports via engine.exportReport and deletes the file after sending', async () => {
    const { handler, engine } = setup();
    const token = await paired(handler);
    const r = await handler.handle(
      req('POST', '/api/reports/export', { token, body: { report: 'vakalatnama_pending', format: 'xlsx', from: '2026-01-01', to: '', company_id: null } }),
    );
    expect(r.status).toBe(200);
    expect(r.bodyFilePath).toBe('/tmp/r.xlsx');
    expect(r.deleteFileAfter).toBe(true);
    expect(r.headers['Content-Disposition']).toBe(`attachment; filename="vakalatnama_pending_2026-11-29.xlsx"; filename*=UTF-8''vakalatnama_pending_2026-11-29.xlsx`);
    expect(engine.calls.at(-1)).toEqual({ method: 'exportReport', args: { report: 'vakalatnama_pending', format: 'xlsx', from: '2026-01-01' } });
    expectSecurityHeaders(r);
  });

  it('validates the request and requires auth', async () => {
    const { handler } = setup();
    expect((await handler.handle(req('POST', '/api/reports/export', { body: { report: 'ageing', format: 'pdf' } }))).status).toBe(401);
    const token = await paired(handler);
    for (const b of [{ report: 'nope', format: 'pdf' }, { report: 'ageing', format: 'doc' }, { report: 'ageing', format: 'pdf', from: '2026-13-01' }, { report: 'ageing', format: 'pdf', from: '2026-03-01', to: '2026-01-01' }, { report: 'ageing', format: 'pdf', company_id: 'x' }]) {
      const r = await handler.handle(req('POST', '/api/reports/export', { token, body: b }));
      expect(r.status, JSON.stringify(b)).toBe(400);
      expect(body(r).error.code).toBe('VALIDATION');
    }
  });

  it('PDF not available → 500 UNKNOWN with the engine message', async () => {
    const { handler } = setup({
      engine: stubEngine({
        exportReport: async () => {
          throw new EngineError('UNKNOWN', 'PDF export is not available on this device');
        },
      }),
    });
    const token = await paired(handler);
    const r = await handler.handle(req('POST', '/api/reports/export', { token, body: { report: 'ageing', format: 'pdf' } }));
    expect(r.status).toBe(500);
    expect(body(r).error.message).toBe('PDF export is not available on this device');
  });
});

describe('/api/changes long-poll', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns immediately when version > since', async () => {
    const { handler, engine } = setup();
    const token = await paired(handler);
    engine.version = 7;
    const r = await handler.handle(req('GET', '/api/changes', { token, query: { since: '3', wait: '25' } }));
    expect(body(r)).toEqual({ data: { version: 7 } });
    // no since → current version right away
    expect(body(await handler.handle(req('GET', '/api/changes', { token }))).data.version).toBe(7);
  });

  it('resolves as soon as the engine changes', async () => {
    const { handler, engine } = setup();
    const token = await paired(handler);
    engine.version = 5;
    const t0 = Date.now();
    const p = handler.handle(req('GET', '/api/changes', { token, query: { since: '5', wait: '10' } }));
    setTimeout(() => engine.bump(), 50);
    const r = await p;
    expect(body(r).data.version).toBe(6);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('times out after wait seconds with the current version (wait capped at 25)', async () => {
    vi.useFakeTimers();
    const { handler, engine } = setup();
    const token = await paired(handler);
    engine.version = 2;
    let done = false;
    const p = handler.handle(req('GET', '/api/changes', { token, query: { since: '2', wait: '999' } })).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(24_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(done).toBe(true);
    expect(body(await p)).toEqual({ data: { version: 2 } });
  });

  it('wait=0 returns at once; bad params → 400; needs auth', async () => {
    const { handler } = setup();
    expect((await handler.handle(req('GET', '/api/changes', { query: { since: '0' } }))).status).toBe(401);
    const token = await paired(handler);
    expect(body(await handler.handle(req('GET', '/api/changes', { token, query: { since: '0', wait: '0' } }))).data.version).toBe(0);
    expect((await handler.handle(req('GET', '/api/changes', { token, query: { since: 'abc' } }))).status).toBe(400);
    expect((await handler.handle(req('GET', '/api/changes', { token, query: { since: '1', wait: '-1' } }))).status).toBe(400);
  });

  it('close() releases pending polls', async () => {
    const { handler } = setup();
    const token = await paired(handler);
    const p = handler.handle(req('GET', '/api/changes', { token, query: { since: '0', wait: '25' } }));
    await new Promise((r) => setTimeout(r, 20));
    handler.close();
    expect(body(await p).data.version).toBe(0);
  });
});

