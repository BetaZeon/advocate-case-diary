import { HTTP_ALLOWED_METHODS } from '@cms/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairingStore } from '../pairing/store';
import { createHttpHandler } from '../http/handler';
import { rng } from '../http/__tests__/helpers';
import { err, makeEnv, type TestEnv } from './helpers';

let env: TestEnv;
afterEach(() => env?.cleanup());

const status = {
  drive_connected: true,
  drive_configured: true,
  last_backup_at: '2026-11-28T10:00:00.000Z',
  last_file_backup_at: null,
};

describe('backup status', () => {
  it('is empty until the phone reports', async () => {
    env = makeEnv();
    expect(await env.engine.get_backup_status({})).toEqual({
      drive_connected: false,
      drive_configured: false,
      last_backup_at: null,
      last_file_backup_at: null,
      updated_at: null,
    });
  });

  it('stores and returns the reported status with updated_at', async () => {
    env = makeEnv('2026-11-29T06:30:00.000Z');
    const saved = await env.engine.set_backup_status(status);
    expect(saved).toEqual({ ...status, updated_at: '2026-11-29T06:30:00.000Z' });
    expect(await env.engine.get_backup_status({})).toEqual(saved);
  });

  it('bumps change_version only when the values change', async () => {
    env = makeEnv();
    const seen: number[] = [];
    env.engine.onChange((v) => seen.push(v));
    const v0 = await env.engine.get_change_version({});
    await env.engine.set_backup_status(status);
    const v1 = await env.engine.get_change_version({});
    expect(v1).toBe(v0 + 1);
    env.advance(60_000);
    const again = await env.engine.set_backup_status(status); // same values: no bump, updated_at refreshed
    expect(await env.engine.get_change_version({})).toBe(v1);
    expect(again.updated_at).toBe(env.clock.now.toISOString());
    expect((await env.engine.get_backup_status({})).updated_at).toBe(env.clock.now.toISOString());
    await env.engine.set_backup_status({ ...status, drive_connected: false });
    expect(await env.engine.get_change_version({})).toBe(v1 + 1);
    expect(seen).toHaveLength(2);
  });

  it('validates input', async () => {
    env = makeEnv();
    expect((await err(() => env.engine.set_backup_status({ ...status, drive_connected: 'yes' as never }))).code).toBe('VALIDATION');
    expect((await err(() => env.engine.set_backup_status({ ...status, last_backup_at: 'not a date' }))).code).toBe('VALIDATION');
    expect((await err(() => env.engine.set_backup_status({} as never))).code).toBe('VALIDATION');
  });

  it('get is HTTP-allowed, set is phone-only (404 over HTTP)', async () => {
    env = makeEnv();
    expect(HTTP_ALLOWED_METHODS).toContain('get_backup_status');
    expect(HTTP_ALLOWED_METHODS).not.toContain('set_backup_status');
    await env.engine.set_backup_status(status);
    const pairing = createPairingStore(env.engine.db, { randomBytes: rng, fixedCode: '123456' });
    const handler = createHttpHandler({ engine: env.engine, platform: env.platform, pairing, appVersion: 't', randomBytes: rng });
    const req = (path: string, body: unknown, token?: string) => ({
      method: 'POST',
      path,
      query: {},
      headers: { host: 'localhost:8787', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      remoteAddress: '127.0.0.1',
      bodyText: JSON.stringify(body),
    });
    const p = await handler.handle(req('/api/pair', { code: '123456' }));
    const token = JSON.parse(p.bodyText!).data.token as string;
    const g = await handler.handle(req('/api/call/get_backup_status', {}, token));
    expect(g.status).toBe(200);
    expect(JSON.parse(g.bodyText!).data).toMatchObject(status);
    const s = await handler.handle(req('/api/call/set_backup_status', { ...status, drive_connected: false }, token));
    expect(s.status).toBe(404);
    expect((await env.engine.get_backup_status({})).drive_connected).toBe(true);
  });
});
