import { createEngine, type Engine } from '@cms/engine';
import { createHttpHandler, createPairingStore } from '@cms/engine/http';
import { createSqliteDriver } from '@/engine/sqliteDriver';
import { openMemoryDb } from '@/engine/__tests__/nodeSqlite';
import { memoryFileStore } from '@/engine/__tests__/memoryFileStore';
import { PortalService, pairUrl, type LocalServerApi, type NativeRequest } from '../portalService';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { randomBytes: nodeRandom } = require('crypto') as { randomBytes(n: number): Uint8Array };
const randomBytes = (n: number) => new Uint8Array(nodeRandom(n));

/** Fake of modules/local-server: records responses, lets the test inject requests and state events. */
function fakeServer() {
  let running = false;
  const requestListeners = new Set<(r: NativeRequest) => void>();
  const stateListeners = new Set<(e: { running: boolean; reason: string }) => void>();
  const responses = new Map<string, { status: number; headers: Record<string, string>; bodyText?: string }>();
  const waiters = new Map<string, (r: { status: number; headers: Record<string, string>; bodyText?: string }) => void>();
  const calls: string[] = [];
  const api: LocalServerApi = {
    isAvailable: true,
    async start(opts) {
      calls.push(`start:${opts.port}`);
      running = true;
      return { port: opts.port ?? 8080, addresses: [{ iface: 'ap0', ip: '192.168.43.1', kind: 'hotspot' }] };
    },
    async stop() {
      calls.push('stop');
      running = false;
    },
    isRunning: () => running,
    getPort: () => (running ? 8080 : null),
    getAddresses: async () => [{ iface: 'ap0', ip: '192.168.43.1' }],
    addRequestListener(cb) {
      requestListeners.add(cb);
      return { remove: () => requestListeners.delete(cb) };
    },
    addStateListener(cb) {
      stateListeners.add(cb);
      return { remove: () => stateListeners.delete(cb) };
    },
    respond(id, res) {
      responses.set(id, res);
      waiters.get(id)?.(res);
      return true;
    },
    async requestNotificationPermission() {
      calls.push('perm');
      return { granted: true };
    },
  };
  let seq = 0;
  /** Simulates Kotlin forwarding one /api request and waits for respond(). */
  const request = (method: string, path: string, opts: { body?: unknown; token?: string; query?: Record<string, string> } = {}) => {
    const id = `r${++seq}`;
    const req: NativeRequest = {
      id,
      method,
      path,
      query: opts.query ?? {},
      headers: {
        host: '192.168.43.1:8080',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130',
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      remoteAddress: '192.168.43.20',
      ...(opts.body !== undefined ? { bodyText: JSON.stringify(opts.body) } : {}),
    };
    const p = new Promise<{ status: number; headers: Record<string, string>; bodyText?: string }>((resolve) => waiters.set(id, resolve));
    for (const l of requestListeners) l(req);
    return p.then((r) => ({ ...r, json: r.bodyText ? JSON.parse(r.bodyText) : undefined }));
  };
  const emitState = (e: { running: boolean; reason: string }) => stateListeners.forEach((l) => l(e));
  return { api, request, emitState, calls, requestListeners, responses };
}

function setup(extra: { verifyPin?: (pin: string) => Promise<{ ok: true } | { ok: false; reason: 'wrong' }> } = {}) {
  const engine: Engine = createEngine({ db: createSqliteDriver(openMemoryDb()), files: memoryFileStore() });
  const server = fakeServer();
  const service = new PortalService({
    ...extra,
    server: server.api,
    getEngine: () => engine,
    createHttpHandler,
    createPairingStore,
    platform: { writeTempFile: async () => '/tmp/x' },
    randomBytes,
    appVersion: '1.2.3',
  });
  return { engine, server, service };
}

describe('PortalService (fake LocalServer + real createHttpHandler + real engine)', () => {
  it('start asks for the notification permission, starts on 8080 and exposes the addresses', async () => {
    const { service, server } = setup();
    await service.start();
    expect(server.calls).toEqual(['perm', 'start:8080']);
    const s = service.getState();
    expect(s).toMatchObject({ running: true, port: 8080 });
    expect(pairUrl(s.addresses[0]!.ip, s.port!)).toBe('http://192.168.43.1:8080/pair/');
    expect(server.requestListeners.size).toBe(1);
  });

  it('bridges health → pair with the on-screen code → get_dashboard', async () => {
    const { service, server, engine } = setup();
    await service.start();
    await engine.create_company({ input: { name: 'Acme Insurance', status: 'active' } as never });

    const health = await server.request('GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.json.data).toMatchObject({ app: 'case-diary', version: '1.2.3' });

    const wrong = await server.request('POST', '/api/pair', { body: { code: '000000' === service.currentCode() ? '111111' : '000000' } });
    expect(wrong.status).toBe(401);

    const pair = await server.request('POST', '/api/pair', { body: { code: service.currentCode(), device_name: 'Office laptop' } });
    expect(pair.status).toBe(200);
    const token = pair.json.data.token as string;
    expect(token.length).toBeGreaterThan(20);
    expect(service.devices()).toHaveLength(1);

    const unauth = await server.request('POST', '/api/call/get_dashboard', { body: {} });
    expect(unauth.status).toBe(401);

    const dash = await server.request('POST', '/api/call/get_dashboard', { body: {}, token });
    expect(dash.status).toBe(200);
    expect(dash.json.data.counts).toMatchObject({ total: 0 });

    const companies = await server.request('POST', '/api/call/list_companies', { body: {}, token });
    expect(companies.json.data.map((c: { name: string }) => c.name)).toEqual(['Acme Insurance']);

    // Phone-only methods are not reachable over HTTP.
    const daily = await server.request('POST', '/api/call/runDailyJobs', { body: {}, token });
    expect(daily.status).toBe(404);

    // Disconnect from the phone → the token stops working.
    service.disconnectAll();
    expect(service.devices()).toHaveLength(0);
    const after = await server.request('POST', '/api/call/get_dashboard', { body: {}, token });
    expect(after.status).toBe(401);
  });

  it('remember this laptop: verifyPin is passed to the handler; lock → PIN unlock; listed as remembered', async () => {
    const pins: string[] = [];
    const { service, server } = setup({
      verifyPin: async (pin) => {
        pins.push(pin);
        return pin === '2580' ? { ok: true } : { ok: false, reason: 'wrong' };
      },
    });
    await service.start();
    const pair = await server.request('POST', '/api/pair', { body: { code: service.currentCode(), remember: true } });
    expect(pair.json.data.trusted_until).toBeTruthy();
    const token = pair.json.data.token as string;
    expect(service.devices()[0]!.trusted_until).toBe(pair.json.data.trusted_until);
    await server.request('POST', '/api/lock', { body: {}, token });
    const locked = await server.request('GET', '/api/session', { token });
    expect(locked.status).toBe(401);
    expect(locked.json.error.detail).toBe('LOCKED');
    expect((await server.request('POST', '/api/unlock', { body: { pin: '1111' }, token })).status).toBe(401);
    expect((await server.request('POST', '/api/unlock', { body: { pin: '2580' }, token })).status).toBe(200);
    expect(pins).toEqual(['1111', '2580']);
    expect((await server.request('GET', '/api/session', { token })).status).toBe(200);
  });

  it('without verifyPin there is no unlock endpoint and remember is ignored', async () => {
    const { service, server } = setup();
    await service.start();
    const pair = await server.request('POST', '/api/pair', { body: { code: service.currentCode(), remember: true } });
    expect(pair.json.data.trusted_until).toBeNull();
    expect((await server.request('POST', '/api/unlock', { body: { pin: '2580' }, token: pair.json.data.token })).status).toBe(404);
  });

  it('rejects foreign Host headers (DNS rebinding) through the bridge', async () => {
    const { service, server } = setup();
    await service.start();
    const id = 'x1';
    const done = new Promise<void>((resolve) => {
      const orig = server.api.respond;
      server.api.respond = (rid, res) => {
        const r = orig(rid, res);
        if (rid === id) resolve();
        return r;
      };
    });
    await service.handle({ id, method: 'GET', path: '/api/health', query: {}, headers: { host: 'evil.example.com' }, remoteAddress: '1.2.3.4' });
    await done;
    expect(server.responses.get(id)?.status).toBe(421);
  });

  it('a crashing handler still answers 500 JSON', async () => {
    const { server } = setup();
    const service = new PortalService({
      server: server.api,
      getEngine: () => {
        throw new Error('db gone');
      },
      createHttpHandler,
      createPairingStore,
      platform: { writeTempFile: async () => '/tmp/x' },
      randomBytes,
      appVersion: '1',
    });
    await service.handle({ id: 'c1', method: 'GET', path: '/api/health', query: {}, headers: {}, remoteAddress: '' });
    expect(server.responses.get('c1')).toMatchObject({ status: 500 });
    expect(JSON.parse(server.responses.get('c1')!.bodyText!).error.code).toBe('UNKNOWN');
  });

  it('new code rotates; Stop from the notification updates the state', async () => {
    const { service, server } = setup();
    await service.start();
    const before = service.currentCode();
    expect(before).toMatch(/^\d{6}$/);
    const v = service.getState().pairingVersion;
    const next = service.newCode();
    expect(next).toMatch(/^\d{6}$/);
    expect(service.currentCode()).toBe(next);
    expect(service.getState().pairingVersion).toBeGreaterThan(v);

    server.emitState({ running: false, reason: 'notification' });
    expect(service.getState()).toMatchObject({ running: false, lastStopReason: 'notification', port: null });
  });

  it('stop() stops the native server', async () => {
    const { service, server } = setup();
    await service.start();
    await service.stop();
    expect(server.calls).toContain('stop');
    expect(service.getState().running).toBe(false);
  });
});

describe('reachableAddresses', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { reachableAddresses } = require('../portalService') as typeof import('../portalService');
  it('drops mobile-data and CLAT addresses, keeps Wi-Fi and hotspot', () => {
    const got = reachableAddresses([
      { iface: 'wlan0', ip: '192.168.16.111', kind: 'wifi' },
      { iface: 'v4-wwan1', ip: '192.0.0.4', kind: 'other' },
      { iface: 'rmnet_data0', ip: '10.12.0.5' },
      { iface: 'ap0', ip: '192.168.43.1', kind: 'hotspot' },
      { iface: 'x', ip: '10.0.0.9', kind: 'cellular' },
    ]);
    expect(got.map((a) => a.ip)).toEqual(['192.168.16.111', '192.168.43.1']);
  });
});
