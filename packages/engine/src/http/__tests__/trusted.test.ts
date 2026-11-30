/** "Remember this laptop": trusted tokens lock after idle, unlock with the app PIN (PHONE_HTTP.unlock / lock). */
import { beforeEach, describe, expect, it } from 'vitest';
import { PHONE_SERVER_DEFAULTS } from '@cms/shared';
import { migrate } from '../../db/schema';
import { createPairingStore, type PairingStore } from '../../pairing/store';
import type { Platform } from '../../types';
import { createHttpHandler, type HttpHandler, type VerifyPin, type VerifyPinResult } from '../handler';
import type { HttpRequest, HttpResponse } from '../types';
import { memoryDb, rng, stubEngine } from './helpers';

const platform: Platform = { writeTempFile: async (n) => `/tmp/${n}` };
let clockMs = 0;
const now = () => new Date(clockMs);
const MIN = 60_000;
const IDLE = PHONE_SERVER_DEFAULTS.tokenIdleMinutes * MIN;

/** Fake PIN vault: PIN 2580; `lockedUntil` simulates the vault's own lockout. */
function fakeVault(pin = '2580') {
  const v = {
    calls: 0,
    lockedUntil: null as number | null,
    wrongLockUntil: null as number | null,
    notSet: false,
    verify: (async (p: string): Promise<VerifyPinResult> => {
      v.calls++;
      if (v.notSet) return { ok: false, reason: 'not_set' };
      if (v.lockedUntil && v.lockedUntil > now().getTime()) return { ok: false, reason: 'locked', lockedUntil: v.lockedUntil };
      if (p === pin) return { ok: true };
      return { ok: false, reason: 'wrong', lockedUntil: v.wrongLockUntil };
    }) as VerifyPin,
  };
  return v;
}

function setup(o: { verifyPin?: VerifyPin | null } = {}) {
  const vault = fakeVault();
  const db = memoryDb();
  migrate(db);
  const pairing = createPairingStore(db, { randomBytes: rng, fixedCode: '123456', now });
  const handler = createHttpHandler({
    engine: stubEngine(),
    platform,
    pairing,
    appVersion: '1.0.0',
    randomBytes: rng,
    now,
    ...(o.verifyPin === null ? {} : { verifyPin: o.verifyPin ?? vault.verify }),
  });
  return { vault, pairing, handler, db };
}

function req(method: string, path: string, init: { body?: unknown; token?: string } = {}): HttpRequest {
  const headers: Record<string, string> = { host: '192.168.43.1:8080' };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  return {
    method,
    path,
    query: {},
    headers,
    remoteAddress: '192.168.43.20',
    bodyText: init.body === undefined ? undefined : JSON.stringify(init.body),
  };
}
const body = (r: HttpResponse) => JSON.parse(r.bodyText ?? 'null');

async function pair(handler: HttpHandler, remember: boolean) {
  const r = await handler.handle(req('POST', '/api/pair', { body: { code: '123456', device_name: 'Laptop', remember } }));
  expect(r.status).toBe(200);
  return body(r).data as { token: string; idle_timeout_minutes: number; trusted_until: string | null };
}
const session = (h: HttpHandler, token: string) => h.handle(req('GET', '/api/session', { token }));
const call = (h: HttpHandler, token: string) => h.handle(req('POST', '/api/call/get_dashboard', { token, body: {} }));
const unlock = (h: HttpHandler, token: string, pin: unknown) => h.handle(req('POST', '/api/unlock', { token, body: { pin } }));

function expectLocked(r: HttpResponse) {
  expect(r.status).toBe(401);
  expect(body(r).error).toMatchObject({ code: 'AUTH', detail: 'LOCKED' });
}

beforeEach(() => {
  clockMs = new Date('2026-11-30T05:00:00Z').getTime();
});

describe('remember this laptop', () => {
  it('pair with remember → trusted_until 30 days ahead; without → null', async () => {
    const { handler, pairing } = setup();
    const t = await pair(handler, true);
    expect(t.trusted_until).toBe(new Date(clockMs + PHONE_SERVER_DEFAULTS.trustedDays * 86_400_000).toISOString());
    const n = await pair(handler, false);
    expect(n.trusted_until).toBeNull();
    const devices = pairing.listDevices();
    expect(devices.map((d) => d.trusted_until).sort()).toEqual([null, t.trusted_until].sort());
    const s = body(await session(handler, t.token)).data.device;
    expect(s.trusted_until).toBe(t.trusted_until);
  });

  it('trusted token: idle → LOCKED on every call; right PIN unlocks and resets idle', async () => {
    const { handler, pairing, vault } = setup();
    const { token } = await pair(handler, true);
    clockMs += IDLE + 1000;
    expectLocked(await session(handler, token));
    expectLocked(await call(handler, token));
    expectLocked(await handler.handle(req('POST', '/api/files/ticket', { token, body: { document_id: 'doc-1' } })));
    expectLocked(await handler.handle(req('GET', '/api/changes', { token })));
    // still listed on the phone while locked
    expect(pairing.listDevices()).toHaveLength(1);

    const u = await unlock(handler, token, '2580');
    expect(u.status).toBe(200);
    expect(body(u).data.device.name).toBe('Laptop');
    expect(vault.calls).toBe(1);
    expect((await call(handler, token)).status).toBe(200);
    // idle clock restarted at unlock
    clockMs += IDLE - 1000;
    expect((await session(handler, token)).status).toBe(200);
  });

  it('wrong PIN → 401 AUTH "Wrong PIN" (still locked); token survives', async () => {
    const { handler } = setup();
    const { token } = await pair(handler, true);
    clockMs += IDLE + 1;
    const r = await unlock(handler, token, '1111');
    expectLocked(r);
    expect(body(r).error.message).toMatch(/^Wrong PIN/);
    expect((await unlock(handler, token, '2580')).status).toBe(200);
  });

  it('malformed PIN → 400 and does not count', async () => {
    const { handler, vault } = setup();
    const { token } = await pair(handler, true);
    for (const p of ['', '12', 'abcd', 1234, null]) expect((await unlock(handler, token, p)).status).toBe(400);
    expect(vault.calls).toBe(0);
  });

  it('vault lockout → 429 TOO_MANY_ATTEMPTS with Retry-After (does not revoke)', async () => {
    const { handler, vault } = setup();
    const { token } = await pair(handler, true);
    clockMs += IDLE + 1;
    vault.lockedUntil = clockMs + 90_000;
    const r = await unlock(handler, token, '2580');
    expect(r.status).toBe(429);
    expect(body(r).error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(r.headers['Retry-After']).toBe('90');
    // a wrong PIN that triggers a vault delay is also 429
    vault.lockedUntil = null;
    vault.wrongLockUntil = clockMs + 30_000;
    const w = await unlock(handler, token, '0000');
    expect(w.status).toBe(429);
    expect(w.headers['Retry-After']).toBe('30');
    vault.wrongLockUntil = null;
    expect((await unlock(handler, token, '2580')).status).toBe(200);
  });

  it(`${PHONE_SERVER_DEFAULTS.unlockMaxFailures} wrong PINs in a row → token revoked (must pair again)`, async () => {
    const { handler, pairing } = setup();
    const { token } = await pair(handler, true);
    clockMs += IDLE + 1;
    for (let i = 1; i < PHONE_SERVER_DEFAULTS.unlockMaxFailures; i++) expectLocked(await unlock(handler, token, '0000'));
    const last = await unlock(handler, token, '0000');
    expect(last.status).toBe(401);
    expect(body(last).error.detail).toBeUndefined();
    expect((await unlock(handler, token, '2580')).status).toBe(401);
    expect(body(await session(handler, token)).error.detail).toBeUndefined();
    expect(pairing.listDevices()).toHaveLength(0);
  });

  it('a right PIN resets the failure count', async () => {
    const { handler } = setup();
    const { token } = await pair(handler, true);
    for (let round = 0; round < 3; round++) {
      for (let i = 1; i < PHONE_SERVER_DEFAULTS.unlockMaxFailures; i++) expectLocked(await unlock(handler, token, '0000'));
      expect((await unlock(handler, token, '2580')).status).toBe(200);
    }
  });

  it('parallel wrong guesses are serialised and still capped', async () => {
    const { handler, vault } = setup();
    const { token } = await pair(handler, true);
    const rs = await Promise.all(Array.from({ length: 20 }, () => unlock(handler, token, '0000')));
    expect(rs.every((r) => r.status === 401)).toBe(true);
    expect(vault.calls).toBe(PHONE_SERVER_DEFAULTS.unlockMaxFailures);
  });

  it('vault not_set → 400 NO_PIN', async () => {
    const { handler, vault } = setup();
    const { token } = await pair(handler, true);
    vault.notSet = true;
    const r = await unlock(handler, token, '2580');
    expect(r.status).toBe(400);
    expect(body(r).error.detail).toBe('NO_PIN');
  });

  it('POST /api/lock locks a trusted token now; revokes an ordinary one', async () => {
    const { handler } = setup();
    const t = await pair(handler, true);
    const l = await handler.handle(req('POST', '/api/lock', { token: t.token }));
    expect(body(l).data).toEqual({ locked: true });
    expectLocked(await session(handler, t.token));
    expect((await handler.handle(req('POST', '/api/lock', { token: t.token }))).status).toBe(200); // idempotent while locked
    expect((await unlock(handler, t.token, '2580')).status).toBe(200);
    expect((await session(handler, t.token)).status).toBe(200);

    const n = await pair(handler, false);
    expect(body(await handler.handle(req('POST', '/api/lock', { token: n.token }))).data).toEqual({ locked: false });
    expect(body(await session(handler, n.token)).error.detail).toBeUndefined();
  });

  it('logout works while locked (revokes)', async () => {
    const { handler } = setup();
    const { token } = await pair(handler, true);
    clockMs += IDLE + 1;
    expect((await handler.handle(req('POST', '/api/logout', { token }))).status).toBe(200);
    expect((await unlock(handler, token, '2580')).status).toBe(401);
  });

  it('after 30 days the trusted token is gone (401 without LOCKED), even with the right PIN', async () => {
    const { handler, pairing } = setup();
    const { token } = await pair(handler, true);
    clockMs += 29 * 86_400_000;
    expect((await unlock(handler, token, '2580')).status).toBe(200);
    clockMs += 86_400_000 + 1000;
    const r = await session(handler, token);
    expect(r.status).toBe(401);
    expect(body(r).error.detail).toBeUndefined();
    expect((await unlock(handler, token, '2580')).status).toBe(401);
    expect(pairing.listDevices()).toHaveLength(0);
  });

  it('non-trusted tokens are unchanged: expire after idle, unlock refused', async () => {
    const { handler, pairing } = setup();
    const { token } = await pair(handler, false);
    const u = await unlock(handler, token, '2580');
    expect(u.status).toBe(400);
    clockMs += IDLE + 1;
    const r = await session(handler, token);
    expect(r.status).toBe(401);
    expect(body(r).error.detail).toBeUndefined();
    expect((await unlock(handler, token, '2580')).status).toBe(401);
    expect(pairing.listDevices()).toHaveLength(0);
  });

  it('no verifyPin → /api/unlock 404, remember ignored, tokens expire normally', async () => {
    const { handler } = setup({ verifyPin: null });
    const { token, trusted_until } = await pair(handler, true);
    expect(trusted_until).toBeNull();
    expect((await unlock(handler, token, '2580')).status).toBe(404);
    clockMs += IDLE + 1;
    const r = await session(handler, token);
    expect(r.status).toBe(401);
    expect(body(r).error.detail).toBeUndefined();
  });

  it('a trusted row in the DB without verifyPin expires like a normal token', async () => {
    const { pairing, db } = setup();
    const { token } = pairing.pair('123456', 'Laptop', null, { trusted: true });
    const plain = createHttpHandler({ engine: stubEngine(), platform, pairing: createPairingStore(db, { randomBytes: rng, now }), appVersion: '1', randomBytes: rng, now });
    expect((await session(plain, token)).status).toBe(200);
    clockMs += IDLE + 1;
    const r = await session(plain, token);
    expect(r.status).toBe(401);
    expect(body(r).error.detail).toBeUndefined();
  });

  it('verifyPin throwing → 500 UNKNOWN, no failure recorded', async () => {
    const { handler } = setup({
      verifyPin: async () => {
        throw new Error('secure store unavailable');
      },
    });
    const { token } = await pair(handler, true);
    const r = await unlock(handler, token, '2580');
    expect(r.status).toBe(500);
    expect(body(r).error.code).toBe('UNKNOWN');
  });
});

describe('pairing store: trusted columns', () => {
  it('migrate adds the v2 columns to an old paired_devices table (idempotent)', () => {
    const db = memoryDb();
    db.exec(`CREATE TABLE paired_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      paired_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, last_ip TEXT, revoked_at TEXT)`);
    db.exec('PRAGMA user_version = 1');
    migrate(db);
    migrate(db);
    const cols = db.all<{ name: string }>('PRAGMA table_info(paired_devices)').map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['trusted_until', 'locked_at', 'unlock_failures']));
    const store: PairingStore = createPairingStore(db, { randomBytes: rng, fixedCode: '123456', now });
    expect(store.pair('123456', 'x', null, { trusted: true }).device.trusted_until).toBeTruthy();
  });

  it('createPairingStore alone (no engine migration) also gets the columns', () => {
    const db = memoryDb();
    const store = createPairingStore(db, { randomBytes: rng, fixedCode: '123456', now });
    const { token } = store.pair('123456', 'x', null, { trusted: true });
    clockMs += IDLE + 1;
    expect(store.authenticate(token, null).status).toBe('locked');
    expect(store.verify(token, null)).toBeNull();
    expect(store.unlock(token, null)?.name).toBe('x');
    expect(store.authenticate(token, null).status).toBe('ok');
  });
});
