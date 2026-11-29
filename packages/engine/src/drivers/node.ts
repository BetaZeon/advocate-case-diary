/**
 * Node drivers (devserver, tests): node:sqlite SqlDriver, filesystem FileStore and a Platform with writeTempFile.
 * Not for React Native.
 */
import { DatabaseSync } from 'node:sqlite';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { FileStore, Platform, SqlDriver, SqlParam } from '../types';

export type NodeSqlDriver = SqlDriver & { close(): void; readonly path: string };

/** Opens (or creates) a SQLite database with node:sqlite. Nested transaction() calls use savepoints. */
export function openNodeDatabase(path: string): NodeSqlDriver {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  let depth = 0;
  let sp = 0;

  const params = (p?: SqlParam[]) => (p ?? []) as (string | number | null)[];

  const driver: NodeSqlDriver = {
    path,
    exec(sql) {
      db.exec(sql);
    },
    run(sql, p) {
      const r = db.prepare(sql).run(...params(p));
      return { changes: Number(r.changes) };
    },
    get<T>(sql: string, p?: SqlParam[]) {
      return db.prepare(sql).get(...params(p)) as T | undefined;
    },
    all<T>(sql: string, p?: SqlParam[]) {
      return db.prepare(sql).all(...params(p)) as T[];
    },
    transaction<T>(fn: () => T): T {
      if (depth === 0) {
        db.exec('BEGIN IMMEDIATE');
        depth++;
        try {
          const r = fn();
          db.exec('COMMIT');
          return r;
        } catch (e) {
          try {
            db.exec('ROLLBACK');
          } catch {
            /* already rolled back */
          }
          throw e;
        } finally {
          depth--;
        }
      }
      const name = `sp_${++sp}`;
      db.exec(`SAVEPOINT ${name}`);
      depth++;
      try {
        const r = fn();
        db.exec(`RELEASE ${name}`);
        return r;
      } catch (e) {
        db.exec(`ROLLBACK TO ${name}`);
        db.exec(`RELEASE ${name}`);
        throw e;
      } finally {
        depth--;
      }
    },
    close() {
      if (db.isOpen) db.close();
    },
  };
  return driver;
}

function assertKey(key: string): void {
  if (!key || key.startsWith('/') || key.includes('\\') || key.split('/').some((p) => p === '..' || p === '.' || p === '')) {
    throw new Error(`invalid file key: ${key}`);
  }
}

/** FileStore over a directory; keys map to relative paths (`<case_id>/<uuid>-<name>`). */
export function createNodeFileStore(rootDir: string): FileStore {
  const root = resolve(rootDir);
  const pathOf = (key: string) => {
    assertKey(key);
    const p = resolve(root, key);
    if (!p.startsWith(root + sep)) throw new Error(`invalid file key: ${key}`);
    return p;
  };

  async function walk(dir: string, out: string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, out);
      else if (e.isFile() && !e.name.endsWith('.tmp')) out.push(relative(root, full).split(sep).join('/'));
    }
  }

  return {
    async importFile(srcPath, key, opts) {
      const dest = pathOf(key);
      await mkdir(dirname(dest), { recursive: true });
      if (opts?.move) {
        try {
          await rename(srcPath, dest);
        } catch {
          await copyFile(srcPath, dest);
          await rm(srcPath, { force: true });
        }
      } else {
        await copyFile(srcPath, dest);
      }
      return { size: (await stat(dest)).size };
    },
    async writeBytes(key, bytes) {
      const dest = pathOf(key);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, bytes);
    },
    async readBytes(key) {
      return new Uint8Array(await readFile(pathOf(key)));
    },
    async exists(key) {
      try {
        return (await stat(pathOf(key))).isFile();
      } catch {
        return false;
      }
    },
    async size(key) {
      return (await stat(pathOf(key))).size;
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
    absolutePath(key) {
      return pathOf(key);
    },
    async listKeys() {
      const out: string[] = [];
      await walk(root, out);
      return out.sort();
    },
    async mtimeMs(key) {
      try {
        return (await stat(pathOf(key))).mtimeMs;
      } catch {
        return null;
      }
    },
  };
}

/** Platform for Node: temp files in tempDir (no htmlToPdf; the devserver adds one). */
export function nodePlatform(tempDir: string): Platform {
  const dir = resolve(tempDir);
  return {
    async writeTempFile(name, bytes) {
      const safe = name.replace(/[^\w.\-]+/g, '_') || 'file';
      const sub = join(dir, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
      await mkdir(sub, { recursive: true });
      const p = join(sub, safe);
      await writeFile(p, bytes);
      return p;
    },
  };
}
