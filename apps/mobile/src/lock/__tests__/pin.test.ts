import { isValidPin, lockoutMs, LOCK_KEYS, MAX_FREE_ATTEMPTS, pinProblem, PinVault, type KeyValueStore } from '../pin';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createHash } = require('crypto') as { createHash(alg: string): { update(s: string): { digest(enc: 'hex'): string } } };

function setup() {
  const data = new Map<string, string>();
  const store: KeyValueStore = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
  let t = 1_000_000;
  let saltSeq = 0;
  const vault = new PinVault({
    store,
    sha256Hex: async (s) => createHash('sha256').update(s).digest('hex'),
    randomHex: () => `salt${++saltSeq}`.padEnd(32, '0'),
    randomBytes: (n) => new Uint8Array(n).map((_, i) => i * 7 + saltSeq),
    now: () => t,
  });
  return { vault, data, advance: (ms: number) => (t += ms) };
}

describe('PIN rules', () => {
  it('accepts 4–6 digits only', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
    expect(pinProblem('1234', '1235')).toMatch(/do not match/);
    expect(pinProblem('1234', '1234')).toBeNull();
  });

  it('delays grow after 5 failures and are capped', () => {
    expect(lockoutMs(MAX_FREE_ATTEMPTS - 1)).toBe(0);
    expect(lockoutMs(5)).toBe(30_000);
    expect(lockoutMs(6)).toBe(60_000);
    expect(lockoutMs(7)).toBe(120_000);
    expect(lockoutMs(50)).toBe(15 * 60_000);
  });
});

describe('PinVault', () => {
  it('stores a salted sha256 hash, never the PIN', async () => {
    const { vault, data } = setup();
    expect(await vault.isSet()).toBe(false);
    await vault.setPin('4321');
    expect(await vault.isSet()).toBe(true);
    const salt = data.get(LOCK_KEYS.salt)!;
    expect(data.get(LOCK_KEYS.hash)).toBe(createHash('sha256').update(salt + '4321').digest('hex'));
    expect([...data.values()].some((v) => v === '4321')).toBe(false);
    expect(await vault.verify('4321')).toEqual({ ok: true });
  });

  it('locks for 30 s after 5 wrong PINs, then grows; a correct PIN resets', async () => {
    const { vault, advance } = setup();
    await vault.setPin('1111');
    for (let i = 1; i <= 4; i++) {
      const r = await vault.verify('2222');
      expect(r).toMatchObject({ ok: false, reason: 'wrong', failures: i, lockedUntil: null });
    }
    const fifth = await vault.verify('2222');
    expect(fifth).toMatchObject({ ok: false, reason: 'wrong', failures: 5 });
    // Even the right PIN is refused while locked.
    expect(await vault.verify('1111')).toMatchObject({ ok: false, reason: 'locked' });
    advance(30_001);
    const sixth = await vault.verify('2222');
    expect(sixth).toMatchObject({ failures: 6 });
    if (!sixth.ok && sixth.reason === 'wrong') expect(sixth.lockedUntil).not.toBeNull();
    advance(60_001);
    expect(await vault.verify('1111')).toEqual({ ok: true });
    expect(await vault.failures()).toBe(0);
    expect(await vault.lockedUntil()).toBeNull();
  });

  it('changePin requires the current PIN', async () => {
    const { vault } = setup();
    await vault.setPin('1111');
    expect((await vault.changePin('9999', '2222')).ok).toBe(false);
    expect((await vault.changePin('1111', '2222')).ok).toBe(true);
    expect((await vault.verify('1111')).ok).toBe(false);
    expect((await vault.verify('2222')).ok).toBe(true);
  });

  it('rejects an invalid new PIN', async () => {
    const { vault } = setup();
    await expect(vault.setPin('12')).rejects.toThrow(/4–6 digits/);
  });
});
