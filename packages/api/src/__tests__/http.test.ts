import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpClient, errorFromResponse, type KeyValueStorage } from '../http';
import { CmsError, NETWORK_ERROR_MESSAGE } from '../errors';
import { listQueue } from '../cases';
import { uploadDocument } from '../documents';
import { exportReport } from '../reports';
import type { AuthState } from '../client';

const BASE = 'http://192.168.43.1:8080';
const TOKEN_KEY = 'cms.phone.token';

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function memStorage(token?: string): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  if (token) map.set(TOKEN_KEY, token);
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

function setup(
  handler: Handler,
  o: { token?: string | null; remembered?: string; baseUrl?: string; xhr?: typeof XMLHttpRequest | null } = {},
) {
  const calls: { url: URL; init: RequestInit; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://same-origin.test');
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>));
    let body: unknown = init.body;
    if (typeof body === 'string' && headers['Content-Type'] === 'application/json') body = JSON.parse(body);
    calls.push({ url, init, headers, body });
    return handler(url, init);
  });
  const storage = memStorage(o.token === null ? undefined : (o.token ?? 'tok'));
  const persistent = memStorage(o.remembered);
  const client = createHttpClient({
    baseUrl: o.baseUrl ?? BASE,
    storage,
    persistentStorage: persistent,
    fetch: fetchFn as unknown as typeof fetch,
    XMLHttpRequest: o.xhr ?? null,
    backoff: { initialMs: 5, maxMs: 40 },
  });
  return { client, calls, storage, persistent, fetchFn };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createHttpClient: call', () => {
  it('POSTs /api/call/<method> with bearer token and JSON args, unwraps data', async () => {
    const { client, calls } = setup(() => json(200, { data: { rows: [], total: 0, page: 1, pageSize: 25, pageCount: 1 } }));
    expect(client.auth.getState()).toBe('unknown');
    await listQueue(client, 'all', { search: 'ram' });
    const c = calls[0]!;
    expect(c.url.href).toBe(`${BASE}/api/call/list_queue`);
    expect(c.init.method).toBe('POST');
    expect(c.headers.Authorization).toBe('Bearer tok');
    expect(c.headers['Content-Type']).toBe('application/json');
    expect(c.body).toEqual({ queue: 'all', page: 1, page_size: 25, search: 'ram' });
    expect(client.auth.getState()).toBe('paired');
  });

  it('defaults to same origin when baseUrl is empty', async () => {
    const { client, calls } = setup(() => json(200, { data: 1 }), { baseUrl: '' });
    await client.call('get_change_version', {});
    expect(calls[0]!.url.href).toBe('http://same-origin.test/api/call/get_change_version');
  });

  it('refuses methods that are not served over HTTP without a request', async () => {
    const { client, calls } = setup(() => json(200, { data: null }));
    await expect(client.call('register_document' as never, {} as never)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls).toHaveLength(0);
  });

  it('maps EngineErrorBody JSON to CmsError', async () => {
    const { client } = setup(() => json(409, { error: { code: 'DUPLICATE', message: 'A company with this name already exists.' } }));
    const err = await client.call('create_company', { input: { name: 'x' } as never }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'DUPLICATE', message: 'A company with this name already exists.', status: 409 });
    expect(client.auth.getState()).toBe('unknown');
  });

  it('401 clears the token and emits unpaired', async () => {
    const { client, storage } = setup(() => json(401, { error: { code: 'AUTH', message: 'Session expired.' } }));
    const states: AuthState[] = [];
    client.auth.subscribe((s) => states.push(s));
    await expect(client.call('get_dashboard', {})).rejects.toMatchObject({ code: 'AUTH', message: 'Session expired.' });
    expect(storage.map.has(TOKEN_KEY)).toBe(false);
    expect(states).toEqual(['unpaired']);
    expect(client.auth.isPaired()).toBe(false);
  });

  it('without a token fails AUTH without a request', async () => {
    const { client, calls } = setup(() => json(200, { data: null }), { token: null });
    expect(client.auth.getState()).toBe('unpaired');
    await expect(client.call('get_dashboard', {})).rejects.toMatchObject({ code: 'AUTH' });
    expect(calls).toHaveLength(0);
  });

  it('network failure → NETWORK with the phone message', async () => {
    const { client } = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    const err = (await client.call('get_dashboard', {}).catch((e: unknown) => e)) as CmsError;
    expect(err.code).toBe('NETWORK');
    expect(err.message).toBe(NETWORK_ERROR_MESSAGE);
  });

  it('non-JSON error bodies map by status; 429 carries Retry-After', () => {
    expect(errorFromResponse(404, 'nope').code).toBe('NOT_FOUND');
    expect(errorFromResponse(413, '').message).toMatch(/too large/);
    expect(errorFromResponse(500, '<html>').code).toBe('UNKNOWN');
    expect(errorFromResponse(429, JSON.stringify({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Locked' } }), '300')).toMatchObject({
      code: 'TOO_MANY_ATTEMPTS',
      retryAfterSeconds: 300,
    });
  });
});

describe('createHttpClient: auth', () => {
  it('pair stores the token and becomes paired; validates the code locally', async () => {
    const { client, calls, storage } = setup(() => json(200, { data: { token: 'NEW', idle_timeout_minutes: 30 } }), { token: null });
    await expect(client.auth.pair('12a456')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls).toHaveLength(0);
    await expect(client.auth.pair(' 123 456 ', 'Office laptop')).resolves.toEqual({ idleTimeoutMinutes: 30 });
    expect(calls[0]!.url.pathname).toBe('/api/pair');
    expect(calls[0]!.headers.Authorization).toBeUndefined();
    expect(calls[0]!.body).toEqual({ code: '123456', device_name: 'Office laptop' });
    expect(storage.map.get(TOKEN_KEY)).toBe('NEW');
    expect(client.auth.getState()).toBe('paired');
    expect(client.auth.isPaired()).toBe(true);
  });

  it('wrong code → AUTH; lockout → TOO_MANY_ATTEMPTS', async () => {
    let n = 0;
    const { client } = setup(
      () =>
        n++ === 0
          ? json(401, { error: { code: 'AUTH', message: 'Wrong pairing code.' } })
          : json(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Pairing locked.' } }, { 'Retry-After': '300' }),
      { token: null },
    );
    await expect(client.auth.pair('000000')).rejects.toMatchObject({ code: 'AUTH', message: 'Wrong pairing code.' });
    await expect(client.auth.pair('000000')).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 300 });
    expect(client.auth.getState()).toBe('unpaired');
  });

  it('checkSession → paired / unpaired; network errors are thrown', async () => {
    let mode: 'ok' | '401' | 'down' = 'ok';
    const { client, calls } = setup(() => {
      if (mode === 'down') throw new TypeError('Failed to fetch');
      return mode === 'ok' ? json(200, { data: { device: { id: 'd' } } }) : json(401, { error: { code: 'AUTH', message: 'x' } });
    });
    await expect(client.auth.checkSession()).resolves.toBe('paired');
    expect(calls[0]!.url.pathname).toBe('/api/session');
    expect(calls[0]!.init.method).toBe('GET');
    mode = 'down';
    await expect(client.auth.checkSession()).rejects.toMatchObject({ code: 'NETWORK' });
    mode = '401';
    await expect(client.auth.checkSession()).resolves.toBe('unpaired');
    await expect(client.auth.checkSession()).resolves.toBe('unpaired');
    expect(calls).toHaveLength(3);
  });

  it('logout revokes on the phone and forgets the token even if the request fails', async () => {
    const { client, calls, storage } = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    await client.auth.logout();
    expect(calls[0]!.url.pathname).toBe('/api/logout');
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(storage.map.size).toBe(0);
    expect(client.auth.getState()).toBe('unpaired');
  });

  it('health needs no token', async () => {
    const { client, calls } = setup(() => json(200, { data: { app: 'case-diary', version: '1', advocate: null } }), { token: null });
    await expect(client.health()).resolves.toMatchObject({ app: 'case-diary' });
    expect(calls[0]!.headers.Authorization).toBeUndefined();
  });
});

describe('createHttpClient: files and reports', () => {
  it('documentUrl requests a ticket and returns an absolute URL', async () => {
    const { client, calls } = setup(() => json(200, { data: { url: '/api/files/TICKET' } }));
    await expect(client.documentUrl('d1', { download: true })).resolves.toBe(`${BASE}/api/files/TICKET`);
    expect(calls[0]!.url.pathname).toBe('/api/files/ticket');
    expect(calls[0]!.body).toEqual({ document_id: 'd1', download: true });
    await client.documentUrl('d2');
    expect(calls[1]!.body).toEqual({ document_id: 'd2' });
  });

  it('exportReport returns bytes with name and type from headers', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4, 0xff]);
    const { client, calls } = setup(
      () =>
        new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': "attachment; filename*=UTF-8''ageing%202026.xlsx",
          },
        }),
    );
    const out = await exportReport(client, { report: 'ageing', format: 'xlsx' });
    expect(calls[0]!.url.pathname).toBe('/api/reports/export');
    expect(calls[0]!.body).toEqual({ report: 'ageing', format: 'xlsx' });
    expect(new Uint8Array(out.data!)).toEqual(bytes);
    expect(out).toMatchObject({ fileName: 'ageing 2026.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  });

  it('upload via fetch (no XHR): raw body + query params', async () => {
    const result = { document_id: 'doc-9', storage_path: 'c/u-a.pdf', mime_type: 'application/pdf', size_bytes: 5 };
    const { client, calls } = setup(() => json(200, { data: result }));
    const progress: number[] = [];
    const body = new Uint8Array(5);
    const res = await uploadDocument(client, { caseId: 'c', categoryId: 'k', fileName: 'a b.pdf', body, onProgress: (f) => progress.push(f) });
    const c = calls[0]!;
    expect(c.url.pathname).toBe('/api/upload');
    expect(Object.fromEntries(c.url.searchParams)).toEqual({ case_id: 'c', category_id: 'k', file_name: 'a b.pdf', mime_type: 'application/pdf' });
    expect(c.headers['Content-Type']).toBe('application/pdf');
    expect(c.headers.Authorization).toBe('Bearer tok');
    expect(c.init.body).toBe(body);
    expect(res.documentId).toBe('doc-9');
    expect(progress).toEqual([0, 1]);
  });

  it('upload rejects fileUri (phone only)', async () => {
    const { client, calls } = setup(() => json(200, { data: null }));
    await expect(client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', fileUri: 'file:///x' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls).toHaveLength(0);
  });
});

/** Minimal XMLHttpRequest fake: emits two progress events then the configured response. */
function fakeXhr(response: { status: number; body: string; headers?: Record<string, string> } | 'network-error') {
  const instances: FakeXhr[] = [];
  class FakeXhr {
    method = '';
    url = '';
    headers: Record<string, string> = {};
    sent: unknown;
    status = 0;
    responseText = '';
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onabort: (() => void) | null = null;
    constructor() {
      instances.push(this);
    }
    open(m: string, u: string) {
      this.method = m;
      this.url = u;
    }
    setRequestHeader(k: string, v: string) {
      this.headers[k] = v;
    }
    getResponseHeader(k: string) {
      return response === 'network-error' ? null : (response.headers?.[k] ?? null);
    }
    send(body: unknown) {
      this.sent = body;
      queueMicrotask(() => {
        if (response === 'network-error') return this.onerror?.();
        this.upload.onprogress?.({ lengthComputable: true, loaded: 2, total: 4 });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
        this.status = response.status;
        this.responseText = response.body;
        this.onload?.();
      });
    }
  }
  return { Xhr: FakeXhr as unknown as typeof XMLHttpRequest, instances };
}

describe('createHttpClient: upload via XMLHttpRequest', () => {
  it('reports real progress and sends auth + content type', async () => {
    const result = { document_id: 'doc-1', storage_path: 'c/u-a.jpg', mime_type: 'image/jpeg', size_bytes: 4 };
    const { Xhr, instances } = fakeXhr({ status: 200, body: JSON.stringify({ data: result }) });
    const { client, calls } = setup(() => json(500, {}), { xhr: Xhr });
    const progress: number[] = [];
    const body = new Blob([new Uint8Array(4)]);
    const res = await client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.jpg', mimeType: 'image/jpeg', body, onProgress: (f) => progress.push(f) });
    expect(res).toEqual(result);
    expect(calls).toHaveLength(0);
    const x = instances[0]!;
    expect(x.method).toBe('POST');
    expect(x.url).toBe(`${BASE}/api/upload?case_id=c&category_id=k&file_name=a.jpg&mime_type=image%2Fjpeg`);
    expect(x.headers.Authorization).toBe('Bearer tok');
    expect(x.headers['Content-Type']).toBe('image/jpeg');
    expect(x.sent).toBe(body);
    expect(progress).toEqual([0, 0.5, 1, 1]);
    expect(client.auth.getState()).toBe('paired');
  });

  it('maps error bodies, 401 → unpaired, and network errors', async () => {
    const e413 = fakeXhr({ status: 413, body: JSON.stringify({ error: { code: 'VALIDATION', message: 'File is too large.' } }) });
    await expect(
      setup(() => json(500, {}), { xhr: e413.Xhr }).client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', body: new Uint8Array(1) }),
    ).rejects.toMatchObject({ code: 'VALIDATION', message: 'File is too large.', status: 413 });

    const e401 = fakeXhr({ status: 401, body: JSON.stringify({ error: { code: 'AUTH', message: 'Expired' } }) });
    const s401 = setup(() => json(500, {}), { xhr: e401.Xhr });
    await expect(s401.client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', body: new Uint8Array(1) })).rejects.toMatchObject({
      code: 'AUTH',
    });
    expect(s401.client.auth.getState()).toBe('unpaired');
    expect(s401.storage.map.size).toBe(0);

    const down = fakeXhr('network-error');
    await expect(
      setup(() => json(500, {}), { xhr: down.Xhr }).client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', body: new Uint8Array(1) }),
    ).rejects.toMatchObject({ code: 'NETWORK', message: NETWORK_ERROR_MESSAGE });
  });
});

describe('createHttpClient: subscribeChanges (long-poll)', () => {
  it('reads the initial version, then long-polls with since=, reporting only changes', async () => {
    const versions = [5, 5, 7, 8];
    let i = 0;
    const { client, calls } = setup(async (url) => {
      if (url.pathname === '/api/call/get_change_version') return json(200, { data: 5 });
      await new Promise((r) => setTimeout(r, 1));
      return json(200, { data: { version: versions[Math.min(i++, versions.length - 1)] } });
    });
    const seen: number[] = [];
    const off = client.subscribeChanges((v) => seen.push(v));
    await vi.waitFor(() => expect(seen).toEqual([7, 8]));
    off();
    const polls = calls.filter((c) => c.url.pathname === '/api/changes');
    expect(polls[0]!.url.search).toBe('?since=5&wait=25');
    expect(polls[0]!.init.method).toBe('GET');
    expect(polls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(polls.some((p) => p.url.search === '?since=7&wait=25')).toBe(true);
  });

  it('backs off on errors (doubling, capped) and recovers', async () => {
    const times: number[] = [];
    let n = 0;
    const { client } = setup((url) => {
      if (url.pathname === '/api/call/get_change_version') {
        times.push(Date.now());
        if (n++ < 4) throw new TypeError('Failed to fetch');
        return json(200, { data: 1 });
      }
      return new Promise<Response>(() => {}); // hang the long-poll
    });
    const off = client.subscribeChanges(() => {});
    await vi.waitFor(() => expect(n).toBe(5), { timeout: 2000 });
    off();
    const gaps = times.slice(1).map((t, k) => t - times[k]!);
    expect(gaps[0]).toBeGreaterThanOrEqual(4); // ~5 ms
    expect(gaps[2]).toBeGreaterThanOrEqual(15); // ~20 ms
    expect(gaps[3]).toBeGreaterThanOrEqual(30); // capped at 40 ms
  });

  it('stops on unsubscribe and aborts the pending long-poll', async () => {
    let signal: AbortSignal | undefined;
    const { client, calls } = setup((url, init) => {
      if (url.pathname === '/api/call/get_change_version') return json(200, { data: 1 });
      signal = init.signal ?? undefined;
      return new Promise<Response>((_res, rej) => signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
    });
    const off = client.subscribeChanges(() => {});
    await vi.waitFor(() => expect(signal).toBeDefined());
    off();
    expect(signal!.aborted).toBe(true);
    const n = calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(n);
  });

  it('pauses while unpaired and resumes after pairing', async () => {
    let paired = false;
    const { client, calls } = setup(
      (url) => {
        if (url.pathname === '/api/pair') {
          paired = true;
          return json(200, { data: { token: 'T2', idle_timeout_minutes: 30 } });
        }
        if (url.pathname === '/api/call/get_change_version') return json(200, { data: 3 });
        return new Promise<Response>(() => {});
      },
      { token: null },
    );
    const off = client.subscribeChanges(() => {});
    await new Promise((r) => setTimeout(r, 30));
    expect(calls).toHaveLength(0);
    await client.auth.pair('123456');
    expect(paired).toBe(true);
    await vi.waitFor(() => expect(calls.some((c) => c.url.pathname === '/api/changes')).toBe(true));
    expect(calls.find((c) => c.url.pathname === '/api/changes')!.headers.Authorization).toBe('Bearer T2');
    off();
  });

  it('a 401 during polling stops requests until paired again', async () => {
    const { client, calls } = setup((url) => {
      if (url.pathname === '/api/call/get_change_version') return json(200, { data: 1 });
      return json(401, { error: { code: 'AUTH', message: 'expired' } });
    });
    const off = client.subscribeChanges(() => {});
    await vi.waitFor(() => expect(client.auth.getState()).toBe('unpaired'));
    const n = calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(n);
    off();
  });
});

describe('createHttpClient: remember this laptop', () => {
  const lockedBody = { error: { code: 'AUTH', message: 'This laptop is locked. Enter your app PIN to continue.', detail: 'LOCKED' } };

  it('pair({ remember }) asks the phone and stores the token in persistent storage only when granted', async () => {
    const until = '2026-12-30T05:00:00.000Z';
    const { client, calls, storage, persistent } = setup(() => json(200, { data: { token: 'REM', idle_timeout_minutes: 30, trusted_until: until } }), {
      token: null,
    });
    await expect(client.auth.pair('123456', { remember: true, deviceName: 'Office' })).resolves.toEqual({ idleTimeoutMinutes: 30, rememberedUntil: until });
    expect(calls[0]!.body).toEqual({ code: '123456', device_name: 'Office', remember: true });
    expect(persistent.map.get(TOKEN_KEY)).toBe('REM');
    expect(storage.map.has(TOKEN_KEY)).toBe(false);
    expect(client.auth.isRemembered?.()).toBe(true);
  });

  it('remember not granted (phone without PIN check) → sessionStorage', async () => {
    const { client, storage, persistent } = setup(() => json(200, { data: { token: 'S', idle_timeout_minutes: 30, trusted_until: null } }), { token: null });
    await expect(client.auth.pair('123456', { remember: true })).resolves.toEqual({ idleTimeoutMinutes: 30 });
    expect(storage.map.get(TOKEN_KEY)).toBe('S');
    expect(persistent.map.has(TOKEN_KEY)).toBe(false);
    expect(client.auth.isRemembered?.()).toBe(false);
  });

  it('pair without remember moves an old remembered token out of persistent storage', async () => {
    const { client, storage, persistent } = setup(() => json(200, { data: { token: 'NEW', idle_timeout_minutes: 30 } }), { token: null, remembered: 'OLD' });
    await client.auth.pair('123456', 'Laptop');
    expect(storage.map.get(TOKEN_KEY)).toBe('NEW');
    expect(persistent.map.has(TOKEN_KEY)).toBe(false);
  });

  it('reads the persistent token first on load', async () => {
    const { client, calls } = setup(() => json(200, { data: { device: {} } }), { token: 'SESSION', remembered: 'REMEMBERED' });
    expect(client.auth.getState()).toBe('unknown');
    await client.auth.checkSession();
    expect(calls[0]!.headers.Authorization).toBe('Bearer REMEMBERED');
  });

  it('401 LOCKED → state locked, token kept; other calls do not leave locked; unlock → paired', async () => {
    let locked = true;
    const { client, calls, persistent } = setup(
      (url) => {
        if (url.pathname === '/api/unlock') {
          const pin = JSON.parse(String(calls.at(-1)!.init.body)).pin;
          if (pin !== '2580') return json(401, { error: { code: 'AUTH', message: 'Wrong PIN. Please try again.', detail: 'LOCKED' } });
          locked = false;
          return json(200, { data: { device: {} } });
        }
        return locked ? json(401, lockedBody) : json(200, { data: { device: {} } });
      },
      { token: null, remembered: 'REM' },
    );
    const states: AuthState[] = [];
    client.auth.subscribe((s) => states.push(s));
    await expect(client.auth.checkSession()).resolves.toBe('locked');
    await expect(client.session()).rejects.toMatchObject({ code: 'AUTH', detail: 'LOCKED' });
    expect(client.auth.getState()).toBe('locked');
    expect(persistent.map.get(TOKEN_KEY)).toBe('REM');
    await expect(client.auth.unlock!('12')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(client.auth.unlock!('1111')).rejects.toMatchObject({ code: 'AUTH', message: 'Wrong PIN. Please try again.' });
    expect(client.auth.getState()).toBe('locked');
    await client.auth.unlock!('2580');
    expect(client.auth.getState()).toBe('paired');
    expect(states).toEqual(['locked', 'paired']);
  });

  it('unlock: lockout → TOO_MANY_ATTEMPTS with retryAfterSeconds; revoked (401 without LOCKED) → unpaired, token gone', async () => {
    let n = 0;
    const { client, persistent } = setup(
      () =>
        ++n === 1
          ? json(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many wrong PINs.' } }, { 'Retry-After': '60' })
          : json(401, { error: { code: 'AUTH', message: 'Too many wrong PINs. This laptop is no longer remembered.' } }),
      { token: null, remembered: 'REM' },
    );
    await expect(client.auth.unlock!('0000')).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 60 });
    await expect(client.auth.unlock!('0000')).rejects.toMatchObject({ code: 'AUTH' });
    expect(client.auth.getState()).toBe('unpaired');
    expect(persistent.map.has(TOKEN_KEY)).toBe(false);
  });

  it('lock(): remembered → POST /api/lock and locked; ordinary → logout', async () => {
    const r = setup(() => json(200, { data: { locked: true } }), { token: null, remembered: 'REM' });
    await r.client.auth.lock!();
    expect(r.calls.map((c) => c.url.pathname)).toEqual(['/api/lock']);
    expect(r.client.auth.getState()).toBe('locked');
    expect(r.persistent.map.get(TOKEN_KEY)).toBe('REM');

    const o = setup(() => json(200, { data: null }), { token: 'T' });
    await o.client.auth.lock!();
    expect(o.calls.map((c) => c.url.pathname)).toEqual(['/api/logout']);
    expect(o.client.auth.getState()).toBe('unpaired');
    expect(o.storage.map.has(TOKEN_KEY)).toBe(false);
  });

  it('logout clears the token from both storages', async () => {
    const { client, storage, persistent } = setup(() => json(200, { data: null }), { token: 'S', remembered: 'R' });
    await client.auth.logout();
    expect(storage.map.has(TOKEN_KEY)).toBe(false);
    expect(persistent.map.has(TOKEN_KEY)).toBe(false);
  });

  it('long-poll pauses while locked and resumes after unlock', async () => {
    let locked = false;
    const { client, calls } = setup(
      (url) => {
        if (url.pathname === '/api/unlock') {
          locked = false;
          return json(200, { data: { device: {} } });
        }
        if (locked) return json(401, lockedBody);
        if (url.pathname === '/api/call/get_change_version') return json(200, { data: 1 });
        locked = true; // the first long-poll finds the laptop locked
        return json(401, lockedBody);
      },
      { token: null, remembered: 'REM' },
    );
    const off = client.subscribeChanges(() => {});
    await vi.waitFor(() => expect(client.auth.getState()).toBe('locked'));
    const n = calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(n);
    await client.auth.unlock!('2580');
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(n + 1));
    off();
  });
});
