/**
 * PIN lock rules — pure TypeScript (hashing, storage and clock injected for tests).
 *
 * - PIN: 4–6 digits. Stored as sha256(salt + pin) (hex) with a random 16-byte salt, in expo-secure-store.
 * - Failed attempts: after MAX_FREE_ATTEMPTS wrong PINs every further attempt is delayed — 30 s, then 60 s, 120 s…
 *   (doubling, capped at 15 min). The counter and the "locked until" time survive restarts.
 * - The app re-locks on cold start and after LOCK_IDLE_TIMEOUT_MS without interaction (src/session/inactivity.ts).
 */

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 6;
export const MAX_FREE_ATTEMPTS = 5;
export const BASE_LOCKOUT_MS = 30_000;
export const MAX_LOCKOUT_MS = 15 * 60_000;
export const LOCK_IDLE_TIMEOUT_MS = 30 * 60_000;

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin);
}

export function pinProblem(pin: string, confirm?: string): string | null {
  if (!isValidPin(pin)) return `PIN must be ${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits.`;
  if (confirm !== undefined && confirm !== pin) return 'The two PINs do not match.';
  return null;
}

/** Delay imposed after `failures` consecutive wrong PINs (0 while failures < MAX_FREE_ATTEMPTS). */
export function lockoutMs(failures: number): number {
  if (failures < MAX_FREE_ATTEMPTS) return 0;
  const steps = failures - MAX_FREE_ATTEMPTS;
  return Math.min(BASE_LOCKOUT_MS * 2 ** Math.min(steps, 20), MAX_LOCKOUT_MS);
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface PinDeps {
  store: KeyValueStore;
  sha256Hex: (text: string) => Promise<string>;
  randomHex: (bytes: number) => string;
  now: () => number;
}

export const LOCK_KEYS = {
  hash: 'cms_lock_pin_hash',
  salt: 'cms_lock_pin_salt',
  failures: 'cms_lock_failures',
  lockedUntil: 'cms_lock_locked_until',
  biometric: 'cms_lock_biometric',
} as const;

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; failures: number; lockedUntil: number | null }
  | { ok: false; reason: 'locked'; lockedUntil: number }
  | { ok: false; reason: 'not_set' };

/** Constant-time-ish comparison of two hex strings. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class PinVault {
  constructor(private readonly d: PinDeps) {}

  async isSet(): Promise<boolean> {
    return !!(await this.d.store.get(LOCK_KEYS.hash));
  }

  async hash(salt: string, pin: string): Promise<string> {
    return this.d.sha256Hex(salt + pin);
  }

  async setPin(pin: string): Promise<void> {
    if (!isValidPin(pin)) throw new Error(pinProblem(pin) ?? 'Invalid PIN.');
    const salt = this.d.randomHex(16);
    const hash = await this.hash(salt, pin);
    await this.d.store.set(LOCK_KEYS.salt, salt);
    await this.d.store.set(LOCK_KEYS.hash, hash);
    await this.resetFailures();
  }

  async lockedUntil(): Promise<number | null> {
    const v = Number(await this.d.store.get(LOCK_KEYS.lockedUntil));
    return Number.isFinite(v) && v > this.d.now() ? v : null;
  }

  async failures(): Promise<number> {
    const v = Number(await this.d.store.get(LOCK_KEYS.failures));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  async verify(pin: string): Promise<VerifyResult> {
    const [hash, salt] = await Promise.all([this.d.store.get(LOCK_KEYS.hash), this.d.store.get(LOCK_KEYS.salt)]);
    if (!hash || salt == null) return { ok: false, reason: 'not_set' };
    const until = await this.lockedUntil();
    if (until) return { ok: false, reason: 'locked', lockedUntil: until };
    if (isValidPin(pin) && sameHex(await this.hash(salt, pin), hash)) {
      await this.resetFailures();
      return { ok: true };
    }
    const failures = (await this.failures()) + 1;
    await this.d.store.set(LOCK_KEYS.failures, String(failures));
    const delay = lockoutMs(failures);
    const lockedUntil = delay > 0 ? this.d.now() + delay : null;
    if (lockedUntil) await this.d.store.set(LOCK_KEYS.lockedUntil, String(lockedUntil));
    return { ok: false, reason: 'wrong', failures, lockedUntil };
  }

  /** Change the PIN after verifying the current one (same attempt limits as unlocking). */
  async changePin(current: string, next: string): Promise<VerifyResult> {
    const r = await this.verify(current);
    if (r.ok) await this.setPin(next);
    return r;
  }

  async resetFailures(): Promise<void> {
    await this.d.store.remove(LOCK_KEYS.failures);
    await this.d.store.remove(LOCK_KEYS.lockedUntil);
  }

  async biometricEnabled(): Promise<boolean> {
    return (await this.d.store.get(LOCK_KEYS.biometric)) === '1';
  }

  async setBiometricEnabled(on: boolean): Promise<void> {
    if (on) await this.d.store.set(LOCK_KEYS.biometric, '1');
    else await this.d.store.remove(LOCK_KEYS.biometric);
  }
}

export function formatWait(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`;
}
