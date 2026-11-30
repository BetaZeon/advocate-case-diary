import { eraseLocalData, type EraseFs } from '@/engine/erase';
import {
  formatRecoveryCode,
  formatRecoveryInput,
  generateRecoveryCode,
  isValidRecoveryCode,
  LOCK_KEYS,
  normaliseRecoveryCode,
  PinVault,
  RECOVERY_ALPHABET,
  RESET_TICKET_TTL_MS,
  type KeyValueStore,
} from '../pin';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeCrypto = require('crypto') as {
  createHash(alg: string): { update(s: string): { digest(enc: 'hex'): string } };
  randomBytes(n: number): Uint8Array;
};

function setup() {
  const data = new Map<string, string>();
  const store: KeyValueStore = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
  let t = 1_000_000;
  const vault = new PinVault({
    store,
    sha256Hex: async (s) => nodeCrypto.createHash('sha256').update(s).digest('hex'),
    randomHex: (n) => [...nodeCrypto.randomBytes(n)].map((b) => b.toString(16).padStart(2, '0')).join(''),
    randomBytes: (n) => new Uint8Array(nodeCrypto.randomBytes(n)),
    now: () => t,
  });
  return { vault, data, advance: (ms: number) => (t += ms) };
}

describe('recovery code format', () => {
  it('generates 12 Crockford characters from the CSPRNG bytes', () => {
    const code = generateRecoveryCode(() => new Uint8Array([0, 1, 31, 32, 255, 18, 21, 24, 27, 8, 9, 10]));
    expect(code).toHaveLength(12);
    expect(code).toBe('01Z0ZJNRV89A');
    for (let i = 0; i < 50; i++) {
      const c = generateRecoveryCode((n) => new Uint8Array(nodeCrypto.randomBytes(n)));
      expect([...c].every((ch) => RECOVERY_ALPHABET.includes(ch))).toBe(true);
      expect(c).not.toMatch(/[ILOU]/);
    }
  });

  it('formats, normalises and validates', () => {
    expect(formatRecoveryCode('ABCDEFGH0123')).toBe('ABCD-EFGH-0123');
    expect(normaliseRecoveryCode(' abcd-efgh 0123 ')).toBe('ABCDEFGH0123');
    expect(normaliseRecoveryCode('o1il')).toBe('0111');
    expect(isValidRecoveryCode('abcd efgh-0123')).toBe(true);
    expect(isValidRecoveryCode('ABCD-EFGH-012')).toBe(false);
    expect(isValidRecoveryCode('ABCD-EFGH-012U')).toBe(false);
    expect(formatRecoveryInput('abcde')).toBe('ABCD-E');
    expect(formatRecoveryInput('ABCD-')).toBe('ABCD');
    expect(formatRecoveryInput('abcd efgh 0123 9')).toBe('ABCD-EFGH-0123');
  });
});

describe('PinVault recovery code', () => {
  it('stores only a salted hash and verifies case-insensitively without dashes', async () => {
    const { vault, data } = setup();
    await vault.setPin('1234');
    expect(await vault.hasRecoveryCode()).toBe(false);
    expect(await vault.verifyRecoveryCode('ABCD-EFGH-0123')).toEqual({ ok: false, reason: 'not_set' });
    const code = vault.newRecoveryCode();
    await vault.saveRecoveryCode(code);
    expect(await vault.hasRecoveryCode()).toBe(true);
    expect([...data.values()].some((v) => v.includes(code))).toBe(false);
    const salt = data.get(LOCK_KEYS.recoverySalt)!;
    expect(data.get(LOCK_KEYS.recoveryHash)).toBe(nodeCrypto.createHash('sha256').update(salt + code).digest('hex'));
    expect(await vault.verifyRecoveryCode(formatRecoveryCode(code).toLowerCase().replace(/-/g, ' '))).toEqual({ ok: true });
  });

  it('wrong codes share the PIN failure counter and lockout', async () => {
    const { vault, advance } = setup();
    await vault.setPin('1234');
    const code = vault.newRecoveryCode();
    await vault.saveRecoveryCode(code);
    const wrong = code === '000000000000' ? '111111111111' : '000000000000';
    await vault.verify('9999');
    await vault.verify('9999');
    for (let i = 3; i <= 4; i++) expect(await vault.verifyRecoveryCode(wrong)).toMatchObject({ reason: 'wrong', failures: i, lockedUntil: null });
    expect(await vault.verifyRecoveryCode(wrong)).toMatchObject({ reason: 'wrong', failures: 5 });
    // Locked: even the right code and the right PIN are refused.
    expect(await vault.verifyRecoveryCode(code)).toMatchObject({ reason: 'locked' });
    expect(await vault.startResetWithRecoveryCode(code)).toMatchObject({ ok: false, reason: 'locked' });
    expect(await vault.verify('1234')).toMatchObject({ reason: 'locked' });
    advance(30_001);
    expect(await vault.verifyRecoveryCode(code)).toEqual({ ok: true });
    expect(await vault.failures()).toBe(0);
  });

  it('reset with a recovery code consumes it and creates a new one', async () => {
    const { vault } = setup();
    await vault.setPin('1234');
    const code = vault.newRecoveryCode();
    await vault.saveRecoveryCode(code);
    await vault.verify('0000');
    const start = await vault.startResetWithRecoveryCode(code);
    if (!start.ok) throw new Error('expected ok');
    const { newRecoveryCode } = await vault.completeReset(start.ticket, '5678');
    expect(newRecoveryCode).not.toBeNull();
    expect(newRecoveryCode).not.toBe(code);
    expect(await vault.verify('5678')).toEqual({ ok: true });
    expect(await vault.verifyRecoveryCode(code)).toMatchObject({ ok: false, reason: 'wrong' });
    expect(await vault.verifyRecoveryCode(newRecoveryCode!)).toEqual({ ok: true });
    // Tickets are single use.
    await expect(vault.completeReset(start.ticket, '1111')).rejects.toThrow(/no longer valid/);
  });

  it('reset after the phone screen lock was verified; failures and lockout are cleared', async () => {
    const { vault } = setup();
    await vault.setPin('1234');
    const code = vault.newRecoveryCode();
    await vault.saveRecoveryCode(code);
    for (let i = 0; i < 6; i++) await vault.verify('0000');
    expect(await vault.lockedUntil()).not.toBeNull();
    expect(await vault.startResetWithDeviceAuth(async () => false)).toEqual({ ok: false, reason: 'device_failed' });
    expect(await vault.startResetWithDeviceAuth(async () => Promise.reject(new Error('x')))).toEqual({ ok: false, reason: 'device_failed' });
    const start = await vault.startResetWithDeviceAuth(async () => true);
    if (!start.ok) throw new Error('expected ok');
    expect(start.ticket.method).toBe('device');
    // The existing recovery code is kept.
    expect(await vault.completeReset(start.ticket, '2468')).toEqual({ newRecoveryCode: null });
    expect(await vault.failures()).toBe(0);
    expect(await vault.lockedUntil()).toBeNull();
    expect(await vault.verify('2468')).toEqual({ ok: true });
    expect(await vault.verifyRecoveryCode(code)).toEqual({ ok: true });
  });

  it('a device reset creates a recovery code when none exists', async () => {
    const { vault } = setup();
    await vault.setPin('1234');
    const start = await vault.startResetWithDeviceAuth(async () => true);
    if (!start.ok) throw new Error('expected ok');
    const r = await vault.completeReset(start.ticket, '2468');
    expect(r.newRecoveryCode).not.toBeNull();
    expect(await vault.verifyRecoveryCode(r.newRecoveryCode!)).toEqual({ ok: true });
  });

  it('rejects forged, expired or invalid-PIN resets', async () => {
    const { vault, advance } = setup();
    await vault.setPin('1234');
    await expect(vault.completeReset({ id: 'forged', method: 'device', expiresAt: Infinity }, '5555')).rejects.toThrow();
    const start = await vault.startResetWithDeviceAuth(async () => true);
    if (!start.ok) throw new Error('expected ok');
    await expect(vault.completeReset({ ...start.ticket, id: 'other' }, '5555')).rejects.toThrow();
    await expect(vault.completeReset(start.ticket, '12')).rejects.toThrow(/4–6 digits/);
    advance(RESET_TICKET_TTL_MS + 1);
    await expect(vault.completeReset(start.ticket, '5555')).rejects.toThrow(/too long/);
    expect(await vault.verify('1234')).toEqual({ ok: true });
  });

  it('clearAll removes every lock key; erased marker survives until cleared', async () => {
    const { vault, data } = setup();
    await vault.setPin('1234');
    await vault.saveRecoveryCode(vault.newRecoveryCode());
    await vault.setBiometricEnabled(true);
    await vault.setRecoveryOffered();
    await vault.clearAll();
    expect(data.size).toBe(0);
    await vault.markErased();
    expect(await vault.isSet()).toBe(false);
    expect(await vault.wasErased()).toBe(true);
    await vault.clearErased();
    expect(await vault.wasErased()).toBe(false);
  });
});

describe('eraseLocalData', () => {
  function memFs(paths: string[]) {
    const files = new Set(paths);
    const fs: EraseFs = {
      exists: (u) => [...files].some((f) => f === u || f.startsWith(`${u}/`)),
      remove: (u) => {
        for (const f of [...files]) if (f === u || f.startsWith(`${u}/`)) files.delete(f);
      },
      mkdirp: (u) => void files.add(u),
    };
    return { fs, files };
  }

  it('closes the DB first, deletes DB + sidecars + documents + extras, then reopens', () => {
    const { fs, files } = memFs([
      'file:///d/SQLite/cms.db',
      'file:///d/SQLite/cms.db-wal',
      'file:///d/SQLite/cms.db-shm',
      'file:///d/SQLite/other.db',
      'file:///d/documents/c1/a.pdf',
      'file:///d/backup-state/pre-restore/cms.db',
      'file:///c/scans/x.jpg',
    ]);
    const calls: string[] = [];
    eraseLocalData(
      {
        closeEngine: () => calls.push(`close:${files.has('file:///d/SQLite/cms.db')}`),
        reopenEngine: () => calls.push(`reopen:${files.has('file:///d/SQLite/cms.db')}`),
      },
      fs,
      { liveDb: 'file:///d/SQLite/cms.db', liveDocs: 'file:///d/documents/', extra: ['file:///d/backup-state', 'file:///c/scans/'] },
    );
    expect(calls).toEqual(['close:true', 'reopen:false']);
    expect([...files].sort()).toEqual(['file:///d/SQLite/other.db', 'file:///d/documents']);
  });

  it('reopens the engine and throws when something cannot be deleted', () => {
    const { fs } = memFs(['file:///d/cms.db']);
    const stuck: EraseFs = { ...fs, remove: () => undefined };
    const calls: string[] = [];
    expect(() =>
      eraseLocalData({ closeEngine: () => calls.push('close'), reopenEngine: () => calls.push('reopen') }, stuck, {
        liveDb: 'file:///d/cms.db',
        liveDocs: 'file:///d/documents',
        extra: [],
      }),
    ).toThrow(/could not delete/);
    expect(calls).toEqual(['close', 'reopen']);
  });
});
