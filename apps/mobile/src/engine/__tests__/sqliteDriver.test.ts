import { createSqliteDriver } from '../sqliteDriver';
import { openMemoryDb } from './nodeSqlite';

function setup() {
  const log: string[] = [];
  const raw = openMemoryDb(log);
  const db = createSqliteDriver(raw);
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  return { db, log, raw };
}

describe('createSqliteDriver', () => {
  it('runs, gets and lists with params; get returns undefined for no row', () => {
    const { db } = setup();
    expect(db.run('INSERT INTO t (v) VALUES (?), (?)', ['a', 'b'])).toEqual({ changes: 2 });
    expect(db.get<{ v: string }>('SELECT v FROM t WHERE id = ?', [2])).toEqual({ v: 'b' });
    expect(db.get('SELECT v FROM t WHERE id = ?', [99])).toBeUndefined();
    expect(db.all<{ v: string }>('SELECT v FROM t ORDER BY id')).toEqual([{ v: 'a' }, { v: 'b' }]);
  });

  it('commits with BEGIN IMMEDIATE and rolls back on throw', () => {
    const { db, log } = setup();
    db.transaction(() => db.run('INSERT INTO t (v) VALUES (?)', ['x']));
    expect(log).toContain('BEGIN IMMEDIATE');
    expect(log).toContain('COMMIT');
    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO t (v) VALUES (?)', ['y']);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(log).toContain('ROLLBACK');
    expect(db.all('SELECT v FROM t')).toEqual([{ v: 'x' }]);
  });

  it('nested transactions join the outer one via savepoints', () => {
    const { db } = setup();
    const out = db.transaction(() => {
      db.run('INSERT INTO t (v) VALUES (?)', ['outer']);
      try {
        db.transaction(() => {
          db.run('INSERT INTO t (v) VALUES (?)', ['inner-fail']);
          throw new Error('inner');
        });
      } catch {
        /* caught */
      }
      db.transaction(() => db.run('INSERT INTO t (v) VALUES (?)', ['inner-ok']));
      return 42;
    });
    expect(out).toBe(42);
    expect(db.all<{ v: string }>('SELECT v FROM t ORDER BY id').map((r) => r.v)).toEqual(['outer', 'inner-ok']);
  });

  it('an outer failure discards inner work too, and the driver is usable afterwards', () => {
    const { db } = setup();
    expect(() =>
      db.transaction(() => {
        db.transaction(() => db.run('INSERT INTO t (v) VALUES (?)', ['a']));
        throw new Error('outer');
      }),
    ).toThrow('outer');
    expect(db.all('SELECT * FROM t')).toEqual([]);
    db.transaction(() => db.run('INSERT INTO t (v) VALUES (?)', ['b']));
    expect(db.all('SELECT v FROM t')).toEqual([{ v: 'b' }]);
  });
});
