import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../core/engine';
import { createNodeFileStore, nodePlatform, openNodeDatabase } from '../drivers/node';
import type { Engine } from '../types';

export interface TestEnv {
  engine: Engine;
  dir: string;
  dbPath: string;
  clock: { now: Date };
  setNow(d: Date | string): void;
  advance(ms: number): void;
  platform: ReturnType<typeof nodePlatform>;
  cleanup(): void;
}

/** Fresh engine on a temp-dir SQLite file with a controllable clock. */
export function makeEnv(start: Date | string = '2026-11-29T06:30:00.000Z'): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), 'cms-engine-'));
  const dbPath = join(dir, 'db.sqlite');
  const db = openNodeDatabase(dbPath);
  const clock = { now: new Date(start) };
  const engine = createEngine({ db, files: createNodeFileStore(join(dir, 'files')), now: () => new Date(clock.now.getTime()), closeDb: () => db.close() });
  return {
    engine,
    dir,
    dbPath,
    clock,
    setNow: (d) => {
      clock.now = new Date(d);
    },
    advance: (ms) => {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    platform: nodePlatform(join(dir, 'tmp')),
    cleanup: () => {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const DAY = 86_400_000;

export async function addCompany(engine: Engine, name: string, status: 'active' | 'inactive' = 'active'): Promise<string> {
  return (await engine.create_company({ input: { name, status } })).id;
}

/** Runs fn and returns the thrown EngineError (fails the test when nothing is thrown). */
export async function err(fn: () => Promise<unknown>): Promise<{ code: string; message: string; detail?: string }> {
  try {
    await fn();
  } catch (e) {
    return e as { code: string; message: string; detail?: string };
  }
  throw new Error('expected an error');
}

export async function newCase(
  engine: Engine,
  companyId: string,
  p: Record<string, unknown> = {},
  opts: { reg?: boolean; dup?: boolean } = {},
): Promise<{ id: string; code: string }> {
  const r = await engine.create_case({
    p_case: { company_id: companyId, appointment_date: '2026-11-24', case_title: 'Case Title', claimant_name: 'Claimant', ...p },
    p_needs_registration: opts.reg ?? false,
    p_allow_duplicate: opts.dup ?? false,
  });
  if (r.status !== 'created') throw new Error('expected created');
  return { id: r.case_id, code: r.case_code };
}
