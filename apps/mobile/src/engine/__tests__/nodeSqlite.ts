/** Test helper: node:sqlite behind expo-sqlite's sync API shape, so the real driver runs against a real SQLite. */
import type { SyncSqliteDb } from '../sqliteDriver';

interface NodeStatement {
  run(...p: (string | number | null)[]): { changes: number | bigint };
  get(...p: (string | number | null)[]): unknown;
  all(...p: (string | number | null)[]): unknown[];
}
interface NodeDb {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
  close(): void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => NodeDb };

export function openMemoryDb(log?: string[]): SyncSqliteDb & { close(): void } {
  const db = new DatabaseSync(':memory:');
  return {
    execSync(sql) {
      log?.push(sql);
      db.exec(sql);
    },
    runSync(sql, params) {
      log?.push(sql);
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
    getFirstSync<T>(sql: string, params: (string | number | null)[]) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    getAllSync<T>(sql: string, params: (string | number | null)[]) {
      return db.prepare(sql).all(...params) as T[];
    },
    close: () => db.close(),
  };
}
