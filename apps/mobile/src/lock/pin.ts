/**
 * PIN lock rules — pure TypeScript (hashing, storage and clock injected for tests).
 *
 * - PIN: 4–6 digits. Stored as sha256(salt + pin) (hex) with a random 16-byte salt, in expo-secure-store.
 * - Failed attempts: after MAX_FREE_ATTEMPTS wrong PINs every further attempt is delayed — 30 s, then 60 s, 120 s…
 *   (doubling, capped at 15 min). The counter and the "locked until" time survive restarts.
 * - The app re-locks on cold start and after LOCK_IDLE_TIMEOUT_MS without interaction (src/session/inactivity.ts).
 * - Recovery code ("Forgot PIN?"): 12 Crockford base32 characters (60 random bits, shown XXXX-XXXX-XXXX). Only a
 *   salted sha256 is stored. Wrong codes count against the same failure counter / lockout as wrong PINs. A code is
 *   consumed when used to reset the PIN and a new one is generated.
 * - A PIN reset needs a short-lived, single-use, in-memory "reset ticket", obtained either with a correct recovery
 *   code or after the phone's own screen lock (PIN / pattern / password / fingerprint) was verified.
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
  /** CSPRNG bytes (recovery codes). */
  randomBytes: (n: number) => Uint8Array;
  now: () => number;
}

export const LOCK_KEYS = {
  hash: 'cms_lock_pin_hash',
  salt: 'cms_lock_pin_salt',
  failures: 'cms_lock_failures',
  lockedUntil: 'cms_lock_locked_until',
  biometric: 'cms_lock_biometric',
  recoveryHash: 'cms_lock_recovery_hash',
  recoverySalt: 'cms_lock_recovery_salt',
  /** '1' once the "set up a recovery code" offer was shown after an unlock (installs from before recovery codes). */
  recoveryOffered: 'cms_lock_recovery_offered',
  /** Set by "Erase and start again"; the first-run screen then shows how to restore a backup. Cleared by setup. */
  erased: 'cms_lock_erased',
  /**
   * Set by "Erase and start again" too, but survives setup: the next Google Drive restore must first confirm the
   * phone's screen lock (when it has one). Cleared once confirmed.
   */
  restoreCheck: 'cms_lock_restore_check',
} as const;

// ---------------------------------------------------------------- recovery code

/** Crockford base32: no I, L, O, U. */
export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_CODE_LENGTH = 12;
/** How long a verified reset (recovery code / phone screen lock) may take to choose the new PIN. */
export const RESET_TICKET_TTL_MS = 10 * 60_000;

/** 12 random characters (each byte & 31 → uniform over the 32-letter alphabet), no grouping. */
export function generateRecoveryCode(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  if (bytes.length < RECOVERY_CODE_LENGTH) throw new Error('Not enough random bytes.');
  let out = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) out += RECOVERY_ALPHABET[bytes[i]! & 31];
  return out;
}

/** `XXXX-XXXX-XXXX` (accepts any form; groups what normaliseRecoveryCode keeps). */
export function formatRecoveryCode(code: string): string {
  const n = normaliseRecoveryCode(code);
  return (n.match(/.{1,4}/g) ?? []).join('-');
}

/**
 * Upper-case, spaces / dashes / dots removed, and Crockford's look-alikes mapped (O → 0, I and L → 1) so a code
 * copied by hand still matches. Anything else is kept as typed (and then fails isValidRecoveryCode).
 */
export function normaliseRecoveryCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function isValidRecoveryCode(input: string): boolean {
  const n = normaliseRecoveryCode(input);
  return n.length === RECOVERY_CODE_LENGTH && [...n].every((ch) => RECOVERY_ALPHABET.includes(ch));
}

/** While typing: upper-case letters/digits only, grouped by 4 (`ABCD-EF`). Max 12 characters. */
export function formatRecoveryInput(typed: string): string {
  const raw = typed.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, RECOVERY_CODE_LENGTH);
  return (raw.match(/.{1,4}/g) ?? []).join('-');
}

export type ResetMethod = 'recovery_code' | 'device';

export interface ResetTicket {
  readonly id: string;
  readonly method: ResetMethod;
  readonly expiresAt: number;
}

export type StartResetResult = { ok: true; ticket: ResetTicket } | Exclude<VerifyResult, { ok: true }>;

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
  private ticket: (ResetTicket & { code?: string }) | null = null;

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
    return this.recordFailure();
  }

  /** Counts one wrong PIN / recovery code and starts the lockout when due. */
  private async recordFailure(): Promise<VerifyResult> {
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

  // ------------------------------------------------------------ recovery code

  async hasRecoveryCode(): Promise<boolean> {
    return !!(await this.d.store.get(LOCK_KEYS.recoveryHash));
  }

  /** A fresh random code (not stored: call saveRecoveryCode once the user has written it down). */
  newRecoveryCode(): string {
    return generateRecoveryCode(this.d.randomBytes);
  }

  /** Stores a salted hash of `code`, replacing any previous code. */
  async saveRecoveryCode(code: string): Promise<void> {
    if (!isValidRecoveryCode(code)) throw new Error('Invalid recovery code.');
    const salt = this.d.randomHex(16);
    const hash = await this.d.sha256Hex(salt + normaliseRecoveryCode(code));
    await this.d.store.set(LOCK_KEYS.recoverySalt, salt);
    await this.d.store.set(LOCK_KEYS.recoveryHash, hash);
  }

  /** Checks a recovery code. Shares the PIN's failure counter and lockout. Does not consume the code. */
  async verifyRecoveryCode(code: string): Promise<VerifyResult> {
    const [hash, salt] = await Promise.all([this.d.store.get(LOCK_KEYS.recoveryHash), this.d.store.get(LOCK_KEYS.recoverySalt)]);
    if (!hash || salt == null) return { ok: false, reason: 'not_set' };
    const until = await this.lockedUntil();
    if (until) return { ok: false, reason: 'locked', lockedUntil: until };
    if (isValidRecoveryCode(code) && sameHex(await this.d.sha256Hex(salt + normaliseRecoveryCode(code)), hash)) {
      await this.resetFailures();
      return { ok: true };
    }
    return this.recordFailure();
  }

  async recoveryOffered(): Promise<boolean> {
    return (await this.d.store.get(LOCK_KEYS.recoveryOffered)) === '1';
  }

  async setRecoveryOffered(): Promise<void> {
    await this.d.store.set(LOCK_KEYS.recoveryOffered, '1');
  }

  // ------------------------------------------------------------ forgotten PIN

  private issueTicket(method: ResetMethod, code?: string): ResetTicket {
    const t = { id: this.d.randomHex(16), method, expiresAt: this.d.now() + RESET_TICKET_TTL_MS };
    this.ticket = { ...t, code };
    return t;
  }

  /** Step 1 with a recovery code: verify it (counts as an attempt) and get a reset ticket. */
  async startResetWithRecoveryCode(code: string): Promise<StartResetResult> {
    const r = await this.verifyRecoveryCode(code);
    if (!r.ok) return r;
    return { ok: true, ticket: this.issueTicket('recovery_code', normaliseRecoveryCode(code)) };
  }

  /**
   * Step 1 with the phone's own screen lock. `authenticate` must run the system prompt (device credential allowed)
   * and resolve true only on success. Not limited by the app's PIN lockout: the phone enforces its own.
   */
  async startResetWithDeviceAuth(authenticate: () => Promise<boolean>): Promise<StartResetResult | { ok: false; reason: 'device_failed' }> {
    if (!(await this.isSet())) return { ok: false, reason: 'not_set' };
    let ok = false;
    try {
      ok = await authenticate();
    } catch {
      ok = false;
    }
    if (!ok) return { ok: false, reason: 'device_failed' };
    return { ok: true, ticket: this.issueTicket('device') };
  }

  /**
   * Step 2: set the new PIN with a valid ticket (single use, expires after RESET_TICKET_TTL_MS). Clears failures and
   * lockout. A used recovery code is consumed and replaced; after a phone-screen-lock reset a code is only created when
   * none exists. Returns the new recovery code (already saved) or null.
   */
  async completeReset(ticket: ResetTicket, newPin: string): Promise<{ newRecoveryCode: string | null }> {
    const t = this.ticket;
    if (!t || t.id !== ticket.id || t.method !== ticket.method) throw new Error('This reset is no longer valid. Start again.');
    if (this.d.now() > t.expiresAt) {
      this.ticket = null;
      throw new Error('This reset took too long. Start again.');
    }
    if (!isValidPin(newPin)) throw new Error(pinProblem(newPin) ?? 'Invalid PIN.');
    if (t.method === 'recovery_code') {
      // The code must still be the stored one (not replaced meanwhile); does not count as a failed attempt.
      const [hash, salt] = await Promise.all([this.d.store.get(LOCK_KEYS.recoveryHash), this.d.store.get(LOCK_KEYS.recoverySalt)]);
      if (!hash || salt == null || !t.code || !sameHex(await this.d.sha256Hex(salt + t.code), hash)) {
        this.ticket = null;
        throw new Error('This recovery code is no longer valid. Start again.');
      }
    }
    this.ticket = null;
    await this.setPin(newPin);
    let newRecoveryCode: string | null = null;
    if (t.method === 'recovery_code' || !(await this.hasRecoveryCode())) {
      await this.d.store.remove(LOCK_KEYS.recoveryHash);
      await this.d.store.remove(LOCK_KEYS.recoverySalt);
      newRecoveryCode = this.newRecoveryCode();
      await this.saveRecoveryCode(newRecoveryCode);
    }
    return { newRecoveryCode };
  }

  /** Abandons a started reset. */
  cancelReset(): void {
    this.ticket = null;
  }

  /** Removes every lock key (PIN, recovery code, counters, flags). Used by "Erase and start again". */
  async clearAll(): Promise<void> {
    this.ticket = null;
    for (const k of Object.values(LOCK_KEYS)) await this.d.store.remove(k);
  }

  async markErased(): Promise<void> {
    await this.d.store.set(LOCK_KEYS.erased, '1');
    await this.d.store.set(LOCK_KEYS.restoreCheck, '1');
  }

  /** True after "Erase and start again" until the phone's screen lock is confirmed for a Google Drive restore. */
  async needsRestoreCheck(): Promise<boolean> {
    return (await this.d.store.get(LOCK_KEYS.restoreCheck)) === '1';
  }

  async clearRestoreCheck(): Promise<void> {
    await this.d.store.remove(LOCK_KEYS.restoreCheck);
  }

  async wasErased(): Promise<boolean> {
    return (await this.d.store.get(LOCK_KEYS.erased)) === '1';
  }

  async clearErased(): Promise<void> {
    await this.d.store.remove(LOCK_KEYS.erased);
  }

  // ------------------------------------------------------------ biometrics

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
