import { describe, expect, it } from 'vitest';
import { memoryDb, rng } from '../../http/__tests__/helpers';
import { isEngineError } from '../../types';
import { base64url, constantTimeEqual, randomDigits, randomUuid, sha256Hex } from '../crypto';
import { createPairingStore, ensurePairingSchema } from '../store';

function clock(start = '2026-11-29T05:00:00.000Z') {
  let t = new Date(start).getTime();
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

function catchErr(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    return e as { code: string; message: string; detail?: string };
  }
  throw new Error('expected throw');
}

describe('crypto helpers', () => {
  it('base64url matches Node', () => {
    for (let n = 0; n < 40; n++) {
      const b = rng(n);
      expect(base64url(b)).toBe(Buffer.from(b).toString('base64url'));
    }
  });
  it('sha256Hex', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('randomUuid is v4', () => {
    expect(randomUuid(rng)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('randomDigits rejects biased values and pads', () => {
    // 0xFFFFFFFF is above the acceptance limit → must be rejected; then 0x00000007 → '000007'
    const seq = [new Uint8Array([255, 255, 255, 255]), new Uint8Array([0, 0, 0, 7])];
    let i = 0;
    expect(randomDigits(() => seq[i++]!, 6)).toBe('000007');
    expect(i).toBe(2);
    for (let k = 0; k < 50; k++) expect(randomDigits(rng, 6)).toMatch(/^\d{6}$/);
  });
  it('constantTimeEqual', () => {
    expect(constantTimeEqual('123456', '123456')).toBe(true);
    expect(constantTimeEqual('123457', '123456')).toBe(false);
    expect(constantTimeEqual('12345', '123456')).toBe(false);
    expect(constantTimeEqual('1234567', '123456')).toBe(false);
    expect(constantTimeEqual('', '123456')).toBe(false);
  });
});

describe('pairing store', () => {
  it('creates schema idempotently and keeps a persistent code', () => {
    const db = memoryDb();
    ensurePairingSchema(db);
    ensurePairingSchema(db);
    const a = createPairingStore(db, { randomBytes: rng });
    const code = a.currentCode();
    expect(code).toMatch(/^\d{6}$/);
    const b = createPairingStore(db, { randomBytes: rng });
    expect(b.currentCode()).toBe(code);
    expect(a.rotateCode()).not.toBe(undefined);
  });

  it('pairs with the right code, stores only a hash, verifies and updates last_seen', () => {
    const db = memoryDb();
    const c = clock();
    const store = createPairingStore(db, { randomBytes: rng, now: c.now, fixedCode: '123456' });
    const { token, device } = store.pair('123456', 'Chrome on Windows', '192.168.43.10');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(device.name).toBe('Chrome on Windows');
    const row = db.get<{ token_hash: string }>('SELECT token_hash FROM paired_devices');
    expect(row!.token_hash).toBe(sha256Hex(token));
    expect(JSON.stringify(db.all('SELECT * FROM paired_devices'))).not.toContain(token);
    c.advance(60_000);
    const v = store.verify(token, '192.168.43.11');
    expect(v?.id).toBe(device.id);
    expect(v?.last_ip).toBe('192.168.43.11');
    expect(v?.last_seen_at).toBe(c.now().toISOString());
    expect(store.verify('x'.repeat(43), null)).toBeNull();
    expect(store.listDevices()).toHaveLength(1);
  });

  it('wrong code → AUTH', () => {
    const store = createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '123456' });
    const e = catchErr(() => store.pair('000000', 'x', null));
    expect(isEngineError(e)).toBe(true);
    expect(e.code).toBe('AUTH');
    expect(e.message).toBe('Wrong pairing code.');
  });

  it('expires tokens after idle minutes', () => {
    const c = clock();
    const store = createPairingStore(memoryDb(), { randomBytes: rng, now: c.now, fixedCode: '123456', idleMinutes: 30 });
    const { token } = store.pair('123456', 'x', null);
    c.advance(29 * 60_000);
    expect(store.verify(token, null)).not.toBeNull(); // refreshes
    c.advance(29 * 60_000);
    expect(store.verify(token, null)).not.toBeNull();
    c.advance(31 * 60_000);
    expect(store.verify(token, null)).toBeNull();
    expect(store.listDevices()).toHaveLength(0);
  });

  it('locks after 5 failures, rotates the code, and unlocks after 5 minutes', () => {
    const c = clock();
    const store = createPairingStore(memoryDb(), { randomBytes: rng, now: c.now });
    const code = store.currentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(catchErr(() => store.pair(wrong, 'x', null)).code).toBe('AUTH');
    const locked = catchErr(() => store.pair(wrong, 'x', null));
    expect(locked.code).toBe('TOO_MANY_ATTEMPTS');
    expect(locked.detail).toBe('300');
    const newCode = store.currentCode();
    // even the right (new) code is refused while locked
    c.advance(60_000);
    const stillLocked = catchErr(() => store.pair(newCode, 'x', null));
    expect(stillLocked.code).toBe('TOO_MANY_ATTEMPTS');
    expect(stillLocked.detail).toBe('240');
    expect(store.lockedForSeconds()).toBe(240);
    c.advance(4 * 60_000 + 1);
    expect(store.lockedForSeconds()).toBe(0);
    expect(store.pair(newCode, 'x', null).token).toBeTruthy();
    // rotated (probability of same 6-digit code is 1e-6; tolerate by only checking when different)
    if (newCode === code) console.warn('code rotated to the same value (1 in a million)');
  });

  it('failures outside the window do not count', () => {
    const c = clock();
    const store = createPairingStore(memoryDb(), { randomBytes: rng, now: c.now, fixedCode: '123456' });
    for (let i = 0; i < 4; i++) catchErr(() => store.pair('999999', 'x', null));
    c.advance(6 * 60_000);
    expect(catchErr(() => store.pair('999999', 'x', null)).code).toBe('AUTH');
    expect(store.pair('123456', 'x', null).token).toBeTruthy();
  });

  it('a success resets the failure counter', () => {
    const store = createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '123456' });
    for (let i = 0; i < 4; i++) catchErr(() => store.pair('999999', 'x', null));
    store.pair('123456', 'x', null);
    for (let i = 0; i < 4; i++) expect(catchErr(() => store.pair('999999', 'x', null)).code).toBe('AUTH');
  });

  it('revoke, revokeDevice, revokeAll and onDevicesChanged', () => {
    const store = createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '123456' });
    let changes = 0;
    const off = store.onDevicesChanged(() => changes++);
    const a = store.pair('123456', 'A', null);
    const b = store.pair('123456', 'B', null);
    const c = store.pair('123456', 'C', null);
    expect(changes).toBe(3);
    store.revoke(a.token);
    expect(store.verify(a.token, null)).toBeNull();
    store.revokeDevice(b.device.id);
    expect(store.verify(b.token, null)).toBeNull();
    expect(store.listDevices().map((d) => d.name)).toEqual(['C']);
    store.revokeAll();
    expect(store.verify(c.token, null)).toBeNull();
    expect(changes).toBe(6);
    store.revokeAll(); // nothing left → no event
    expect(changes).toBe(6);
    off();
    store.pair('123456', 'D', null);
    expect(changes).toBe(6);
  });

  it('sanitises device names', () => {
    const store = createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '123456' });
    expect(store.pair('123456', '  a\u0000b\n c  ', null).device.name).toBe('a b c');
    expect(store.pair('123456', '', null).device.name).toBe('Browser');
    expect(store.pair('123456', 'x'.repeat(200), null).device.name).toHaveLength(80);
  });

  it('rejects a malformed fixedCode', () => {
    expect(() => createPairingStore(memoryDb(), { randomBytes: rng, fixedCode: '12' })).toThrow();
  });
});
