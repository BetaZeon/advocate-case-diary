/**
 * Pairing and bearer-token auth for the web portal (docs/PHONE_SERVER.md "Phone HTTP server").
 * - A 6-digit code is shown on the phone. A browser POSTs it to /api/pair and gets a 32-byte base64url token.
 * - Tokens are stored as sha256 hex in `paired_devices` (created by the engine migration; ensured here too).
 * - Tokens expire after `idleMinutes` without requests.
 * - After `maxFailures` wrong codes within `lockMinutes`, pairing locks for `lockMinutes` and the code rotates.
 * Pure TS, Hermes-safe. All state lives in SQLite, so it survives a server restart.
 */
import { PHONE_SERVER_DEFAULTS, type PairedDevice } from '@cms/shared';
import { EngineError, type RandomBytes, type SqlDriver } from '../types';
import { constantTimeEqual, randomDigits, randomToken, randomUuid, sha256Hex } from './crypto';

export interface PairingStore {
  currentCode(): string;
  rotateCode(): string;
  listDevices(): PairedDevice[];
  revokeDevice(id: string): void;
  revokeAll(): void;
  /** Exchanges a pairing code for a bearer token. Throws AUTH (wrong code) or TOO_MANY_ATTEMPTS (detail = seconds). */
  pair(code: string, deviceName: string, ip: string | null): { token: string; device: PairedDevice };
  /** Valid, non-idle token → its device (and touches last_seen_at / last_ip); otherwise null. */
  verify(token: string, ip: string | null): PairedDevice | null;
  /** Revokes the device that owns `token` (logout). */
  revoke(token: string): void;
  /** Seconds until pairing unlocks, or 0. */
  lockedForSeconds(): number;
  readonly idleMinutes: number;
  onDevicesChanged(cb: () => void): () => void;
}

export interface PairingStoreOptions {
  randomBytes: RandomBytes;
  now?: () => Date;
  /** Dev/e2e only: always use this code (rotation keeps it). */
  fixedCode?: string;
  idleMinutes?: number;
  maxFailures?: number;
  lockMinutes?: number;
}

/** Idempotent. `paired_devices` matches the engine migration; `pairing_state` is owned by this module. */
export function ensurePairingSchema(db: SqlDriver): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS paired_devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      paired_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_ip TEXT,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS pairing_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      code TEXT NOT NULL,
      failures TEXT NOT NULL DEFAULT '[]',
      locked_until TEXT
    );
  `);
}

interface DeviceRow {
  id: string;
  name: string;
  token_hash: string;
  paired_at: string;
  last_seen_at: string;
  last_ip: string | null;
  revoked_at: string | null;
}
interface StateRow {
  code: string;
  failures: string;
  locked_until: string | null;
}

function toDevice(r: DeviceRow): PairedDevice {
  return { id: r.id, name: r.name, paired_at: r.paired_at, last_seen_at: r.last_seen_at, last_ip: r.last_ip };
}

export function cleanDeviceName(name: string | null | undefined): string {
  const s = (name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || 'Browser';
}

export function createPairingStore(db: SqlDriver, opts: PairingStoreOptions): PairingStore {
  const now = opts.now ?? (() => new Date());
  const codeLength = PHONE_SERVER_DEFAULTS.pairingCodeLength;
  const idleMinutes = opts.idleMinutes ?? PHONE_SERVER_DEFAULTS.tokenIdleMinutes;
  const maxFailures = opts.maxFailures ?? PHONE_SERVER_DEFAULTS.pairingMaxFailures;
  const lockMinutes = opts.lockMinutes ?? PHONE_SERVER_DEFAULTS.pairingLockMinutes;
  const fixed = opts.fixedCode;
  if (fixed !== undefined && !new RegExp(`^\\d{${codeLength}}$`).test(fixed)) {
    throw new Error(`fixedCode must be ${codeLength} digits`);
  }
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const cb of listeners) {
      try {
        cb();
      } catch {
        /* listener errors must not break auth */
      }
    }
  };

  ensurePairingSchema(db);
  const newCode = () => fixed ?? randomDigits(opts.randomBytes, codeLength);
  const state = (): StateRow => {
    let s = db.get<StateRow>('SELECT code, failures, locked_until FROM pairing_state WHERE id = 1');
    if (!s) {
      db.run('INSERT OR IGNORE INTO pairing_state (id, code, failures, locked_until) VALUES (1, ?, ?, NULL)', [newCode(), '[]']);
      s = db.get<StateRow>('SELECT code, failures, locked_until FROM pairing_state WHERE id = 1')!;
    }
    if (fixed !== undefined && s.code !== fixed) {
      db.run('UPDATE pairing_state SET code = ? WHERE id = 1', [fixed]);
      s = { ...s, code: fixed };
    }
    return s;
  };
  state();

  const idleCutoff = () => new Date(now().getTime() - idleMinutes * 60_000).toISOString();
  const lockedFor = (s: StateRow): number => {
    if (!s.locked_until) return 0;
    const ms = new Date(s.locked_until).getTime() - now().getTime();
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  };
  const rotate = (): string => {
    const code = newCode();
    db.run('UPDATE pairing_state SET code = ? WHERE id = 1', [code]);
    return code;
  };

  return {
    idleMinutes,
    currentCode: () => state().code,
    rotateCode: () => {
      state();
      return rotate();
    },
    lockedForSeconds: () => lockedFor(state()),

    pair(code, deviceName, ip) {
      // Decide inside a transaction so concurrent guesses cannot skip the failure counter.
      const outcome = db.transaction(() => {
        const s = state();
        const wait = lockedFor(s);
        if (wait > 0) return { kind: 'locked' as const, wait };
        const t = now();
        const given = typeof code === 'string' ? code.trim() : '';
        if (constantTimeEqual(given, s.code)) {
          const token = randomToken(opts.randomBytes, 32);
          const ts = t.toISOString();
          const row: DeviceRow = {
            id: randomUuid(opts.randomBytes),
            name: cleanDeviceName(deviceName),
            token_hash: sha256Hex(token),
            paired_at: ts,
            last_seen_at: ts,
            last_ip: ip || null,
            revoked_at: null,
          };
          db.run('INSERT INTO paired_devices (id, name, token_hash, paired_at, last_seen_at, last_ip, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)', [
            row.id,
            row.name,
            row.token_hash,
            row.paired_at,
            row.last_seen_at,
            row.last_ip,
          ]);
          db.run("UPDATE pairing_state SET failures = '[]', locked_until = NULL WHERE id = 1");
          return { kind: 'ok' as const, token, device: toDevice(row) };
        }
        const windowStart = t.getTime() - lockMinutes * 60_000;
        let failures: number[] = [];
        try {
          const parsed: unknown = JSON.parse(s.failures);
          if (Array.isArray(parsed)) failures = parsed.filter((x): x is number => typeof x === 'number' && x > windowStart);
        } catch {
          failures = [];
        }
        failures.push(t.getTime());
        if (failures.length >= maxFailures) {
          const until = new Date(t.getTime() + lockMinutes * 60_000).toISOString();
          db.run("UPDATE pairing_state SET failures = '[]', locked_until = ? WHERE id = 1", [until]);
          rotate();
          return { kind: 'locked' as const, wait: lockMinutes * 60 };
        }
        db.run('UPDATE pairing_state SET failures = ?, locked_until = NULL WHERE id = 1', [JSON.stringify(failures)]);
        return { kind: 'wrong' as const };
      });
      if (outcome.kind === 'locked') {
        throw new EngineError('TOO_MANY_ATTEMPTS', 'Too many wrong codes. Try again in a few minutes.', String(outcome.wait));
      }
      if (outcome.kind === 'wrong') throw new EngineError('AUTH', 'Wrong pairing code.');
      emit();
      return { token: outcome.token, device: outcome.device };
    },

    verify(token, ip) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
      const row = db.get<DeviceRow>('SELECT * FROM paired_devices WHERE token_hash = ? AND revoked_at IS NULL', [sha256Hex(token)]);
      if (!row) return null;
      if (row.last_seen_at < idleCutoff()) return null;
      const ts = now().toISOString();
      const lastIp = ip || row.last_ip;
      db.run('UPDATE paired_devices SET last_seen_at = ?, last_ip = ? WHERE id = ?', [ts, lastIp, row.id]);
      return toDevice({ ...row, last_seen_at: ts, last_ip: lastIp });
    },

    revoke(token) {
      if (typeof token !== 'string' || !token) return;
      const r = db.run('UPDATE paired_devices SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [now().toISOString(), sha256Hex(token)]);
      if (r.changes > 0) emit();
    },

    listDevices() {
      return db
        .all<DeviceRow>('SELECT * FROM paired_devices WHERE revoked_at IS NULL AND last_seen_at >= ? ORDER BY last_seen_at DESC, id', [idleCutoff()])
        .map(toDevice);
    },

    revokeDevice(id) {
      const r = db.run('UPDATE paired_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now().toISOString(), id]);
      if (r.changes > 0) emit();
    },

    revokeAll() {
      const r = db.run('UPDATE paired_devices SET revoked_at = ? WHERE revoked_at IS NULL', [now().toISOString()]);
      if (r.changes > 0) emit();
    },

    onDevicesChanged(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
