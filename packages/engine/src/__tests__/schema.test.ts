import { DEFAULT_REMINDER_THRESHOLDS, HTTP_ALLOWED_METHODS, LOCAL_OWNER_ID, SYSTEM_DOCUMENT_CATEGORIES } from '@cms/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, SCHEMA_VERSION } from '../db/schema';
import { openNodeDatabase } from '../drivers/node';
import { createEngine } from '../core/engine';
import { ENGINE_METHOD_NAMES } from '../core/engine';
import { addDays, daysBetween, formatIstDate, istDate, istMidnightUtc, todayIst } from '../core/ist';
import { type TestEnv, makeEnv } from './helpers';

let env: TestEnv;
afterEach(() => env?.cleanup());

describe('schema / migrate', () => {
  it('creates the schema, seeds defaults and is idempotent', async () => {
    env = makeEnv();
    const db = env.engine.db;
    expect(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(SCHEMA_VERSION);
    expect(db.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    expect(db.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal');
    migrate(db);
    migrate(db);
    const cats = await env.engine.list_categories({});
    expect(cats.map((c) => c.code)).toEqual(SYSTEM_DOCUMENT_CATEGORIES.map((c) => c.code));
    expect(cats.every((c) => c.owner_id === null)).toBe(true);
    const s = await env.engine.get_settings({});
    expect(s).toMatchObject({ owner_id: LOCAL_OWNER_ID, ...DEFAULT_REMINDER_THRESHOLDS });
    const p = await env.engine.get_profile({});
    expect(p.id).toBe(LOCAL_OWNER_ID);
    expect(db.get<{ n: number }>(`SELECT count(*) AS n FROM paired_devices`)?.n).toBe(0);
    expect(await env.engine.get_change_version({})).toBe(0);
  });

  it('a second engine on the same file keeps data (no re-seed)', async () => {
    env = makeEnv();
    await env.engine.create_category({ name: 'Custom One' });
    const db2 = openNodeDatabase(env.dbPath);
    const e2 = createEngine({ db: db2, files: env.engine.files });
    expect((await e2.list_categories({})).length).toBe(SYSTEM_DOCUMENT_CATEGORIES.length + 1);
    db2.close();
  });

  it('enforces constraints at the SQL level', () => {
    env = makeEnv();
    const db = env.engine.db;
    expect(() => db.run(`INSERT INTO notifications (id, owner_id, type, title, created_at) VALUES ('x', 'o', 'bogus', 't', 'now')`)).toThrow(/CHECK/);
    expect(() =>
      db.run(`INSERT INTO cases (id, owner_id, case_code, company_id, appointment_date, case_title, claimant_name, created_at, updated_at)
              VALUES ('c', 'o', 'CMS-2026-00001', 'missing', '2026-01-01', 't', 'c', 'x', 'x')`),
    ).toThrow(/FOREIGN KEY/);
  });

  it('exposes every EngineContract method', () => {
    env = makeEnv();
    for (const m of ENGINE_METHOD_NAMES) expect(typeof (env.engine as unknown as Record<string, unknown>)[m]).toBe('function');
    expect(ENGINE_METHOD_NAMES.length).toBe(42);
    for (const m of HTTP_ALLOWED_METHODS) expect(ENGINE_METHOD_NAMES).toContain(m);
  });
});

describe('IST helpers', () => {
  it('uses a fixed +05:30 offset', () => {
    expect(istDate('2026-11-28T18:29:59.999Z')).toBe('2026-11-28');
    expect(istDate('2026-11-28T18:30:00.000Z')).toBe('2026-11-29');
    expect(todayIst(new Date('2026-12-31T19:00:00Z'))).toBe('2027-01-01');
    expect(istMidnightUtc('2026-11-29')).toBe('2026-11-28T18:30:00.000Z');
    expect(daysBetween('2026-03-01', '2026-02-27')).toBe(2);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(formatIstDate('2026-03-04T20:00:00Z')).toBe('05 Mar 2026');
  });
});
