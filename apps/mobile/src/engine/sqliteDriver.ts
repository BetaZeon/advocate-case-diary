import type { SqlDriver, SqlParam } from '@cms/engine';

/** The subset of expo-sqlite's `SQLiteDatabase` sync API the driver needs (also easy to fake in tests). */
export interface SyncSqliteDb {
  execSync(source: string): void;
  runSync(source: string, params: SqlParam[]): { changes: number };
  getFirstSync<T>(source: string, params: SqlParam[]): T | null;
  getAllSync<T>(source: string, params: SqlParam[]): T[];
}

/**
 * SqlDriver over expo-sqlite's synchronous API.
 * transaction(): the outermost call runs BEGIN IMMEDIATE … COMMIT (ROLLBACK + rethrow on error); nested calls join it
 * through a SAVEPOINT so a caught inner failure only undoes the inner work.
 */
export function createSqliteDriver(db: SyncSqliteDb): SqlDriver {
  let depth = 0;
  return {
    exec(sql) {
      db.execSync(sql);
    },
    run(sql, params = []) {
      const r = db.runSync(sql, params);
      return { changes: r.changes };
    },
    get<T>(sql: string, params: SqlParam[] = []) {
      const row = db.getFirstSync<T>(sql, params);
      return row ?? undefined;
    },
    all<T>(sql: string, params: SqlParam[] = []) {
      return db.getAllSync<T>(sql, params);
    },
    transaction<T>(fn: () => T): T {
      if (depth === 0) {
        db.execSync('BEGIN IMMEDIATE');
        depth++;
        try {
          const out = fn();
          db.execSync('COMMIT');
          return out;
        } catch (e) {
          try {
            db.execSync('ROLLBACK');
          } catch {
            /* transaction may already be gone */
          }
          throw e;
        } finally {
          depth--;
        }
      }
      const name = `sp_${depth}`;
      db.execSync(`SAVEPOINT ${name}`);
      depth++;
      try {
        const out = fn();
        db.execSync(`RELEASE ${name}`);
        return out;
      } catch (e) {
        try {
          db.execSync(`ROLLBACK TO ${name}`);
          db.execSync(`RELEASE ${name}`);
        } catch {
          /* ignore */
        }
        throw e;
      } finally {
        depth--;
      }
    },
  };
}
