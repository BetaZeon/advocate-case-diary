/**
 * The on-phone backend singleton. See ./README.md (API used by the backup and web-portal code).
 */
import * as Crypto from 'expo-crypto';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { createEngine, type Engine } from '@cms/engine';
import { createFileStore, documentsRoot } from './fileStore';
import { toPath } from './paths';
import { createSqliteDriver } from './sqliteDriver';

export const DB_NAME = 'cms.db';

let current: { engine: Engine; sqlite: SQLiteDatabase } | null = null;
const listeners = new Set<(e: Engine) => void>();

function open(): { engine: Engine; sqlite: SQLiteDatabase } {
  const sqlite = openDatabaseSync(DB_NAME);
  sqlite.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const db = createSqliteDriver(sqlite);
  // createEngine runs the idempotent migrations (PRAGMA user_version), so restored older backups upgrade.
  const engine = createEngine({
    db,
    files: createFileStore(),
    uuid: () => Crypto.randomUUID(),
    closeDb: () => sqlite.closeSync(),
  });
  return { engine, sqlite };
}

/** The engine (opens + migrates cms.db on first use). */
export function getEngine(): Engine {
  if (!current) current = open();
  return current.engine;
}

/** Close the DB connection. The next getEngine() reopens it. */
export function closeEngine(): void {
  if (!current) return;
  const c = current;
  current = null;
  try {
    c.engine.close();
  } catch {
    try {
      c.sqlite.closeSync();
    } catch {
      /* already closed */
    }
  }
}

/** Close and reopen (after a restore replaced the DB file); subscribers get the new instance. */
export function reopenEngine(): Engine {
  closeEngine();
  const e = getEngine();
  for (const l of listeners) l(e);
  return e;
}

export function subscribeEngine(cb: (e: Engine) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Absolute path (no file://) of cms.db. */
export function getDbPath(): string {
  if (current) return toPath(current.sqlite.databasePath);
  return `${getDbDir()}/${DB_NAME}`;
}

/** Folder holding cms.db and its -wal / -shm files. */
export function getDbDir(): string {
  if (current) {
    const p = toPath(current.sqlite.databasePath);
    return p.slice(0, p.lastIndexOf('/'));
  }
  // expo-sqlite default: <filesDir>/SQLite
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { defaultDatabaseDirectory } = require('expo-sqlite') as { defaultDatabaseDirectory: string };
  return toPath(String(defaultDatabaseDirectory)).replace(/\/+$/, '');
}

/** FileStore root as a file:// URI (…/documents/). */
export function getDocumentsDir(): string {
  return documentsRoot().uri;
}
