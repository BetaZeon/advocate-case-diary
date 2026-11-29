import type { FileStore, SqlDriver } from '../types';
import { randomUuid } from './util';

/** Shared state for every core module. */
export interface Ctx {
  db: SqlDriver;
  files: FileStore;
  /** Current instant (engine clock; overridable while seeding). */
  now(): Date;
  nowIso(): string;
  uuid(): string;
  /** Runs fn in a write transaction, bumps meta.change_version, notifies listeners after the outermost commit. */
  write<T>(fn: () => T): T;
  changeVersion(): number;
  onChange(listener: (version: number) => void): () => void;
  /** Seeding only: pin the clock to a fixed instant (null = back to the real clock). */
  setClock(d: Date | null): void;
}

export function createCtx(opts: { db: SqlDriver; files: FileStore; now?: () => Date; uuid?: () => string }): Ctx {
  const listeners = new Set<(version: number) => void>();
  const baseNow = opts.now ?? (() => new Date());
  let pinned: Date | null = null;
  let depth = 0;
  let pendingNotify = false;

  const changeVersion = (): number => {
    const r = opts.db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'change_version'`);
    return r ? Number(r.value) : 0;
  };

  const ctx: Ctx = {
    db: opts.db,
    files: opts.files,
    now: () => (pinned ? new Date(pinned.getTime()) : baseNow()),
    nowIso: () => ctx.now().toISOString(),
    uuid: opts.uuid ?? randomUuid,
    changeVersion,
    write<T>(fn: () => T): T {
      depth++;
      let result: T;
      try {
        result = opts.db.transaction(() => {
          const r = fn();
          opts.db.run(`UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'change_version'`);
          return r;
        });
        pendingNotify = true;
      } catch (e) {
        if (depth === 1) pendingNotify = false; // outermost write rolled back: nothing to announce
        throw e;
      } finally {
        depth--;
      }
      if (depth === 0 && pendingNotify) {
        pendingNotify = false;
        const v = changeVersion();
        for (const l of [...listeners]) {
          try {
            l(v);
          } catch {
            /* listener errors never break a write */
          }
        }
      }
      return result;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setClock(d) {
      pinned = d ? new Date(d.getTime()) : null;
    },
  };
  return ctx;
}

/** private.log_activity */
export function logActivity(ctx: Ctx, ownerId: string, caseId: string, event: string, description: string, metadata: Record<string, unknown> = {}): void {
  ctx.db.run(
    `INSERT INTO case_activity (owner_id, case_id, event_type, description, metadata, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [ownerId, caseId, event, description, JSON.stringify(metadata ?? {}), ctx.nowIso()],
  );
}

/** private.notify (ON CONFLICT (dedupe_key) DO NOTHING). Returns rows inserted. */
export function notify(
  ctx: Ctx,
  ownerId: string,
  caseId: string | null,
  type: string,
  title: string,
  body: string | null = null,
  dedupeKey: string | null = null,
): number {
  return ctx.db.run(
    `INSERT OR IGNORE INTO notifications (id, owner_id, case_id, type, title, body, dedupe_key, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    [ctx.uuid(), ownerId, caseId, type, title, body, dedupeKey, ctx.nowIso()],
  ).changes;
}
