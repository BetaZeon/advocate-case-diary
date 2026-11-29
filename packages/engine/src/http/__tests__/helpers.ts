/** Test fakes: an in-memory node:sqlite SqlDriver and a stub Engine. */
import { createRequire } from 'node:module';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import type { Engine, SqlDriver, SqlParam } from '../../types';

const require = createRequire(import.meta.url);

export function memoryDb(): SqlDriver {
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  let depth = 0;
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params: SqlParam[] = []) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    get: <T,>(sql: string, params: SqlParam[] = []) => db.prepare(sql).get(...params) as T | undefined,
    all: <T,>(sql: string, params: SqlParam[] = []) => db.prepare(sql).all(...params) as T[],
    transaction<T>(fn: () => T): T {
      if (depth > 0) return fn();
      db.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
  };
}

export const rng = (n: number) => new Uint8Array(nodeRandomBytes(n));

export interface StubEngine extends Engine {
  calls: { method: string; args: unknown }[];
  version: number;
  bump(): void;
}

/** Minimal Engine: methods are created on demand; override any with `overrides`. */
export function stubEngine(overrides: Partial<Record<string, (...a: any[]) => any>> = {}): StubEngine {
  const listeners = new Set<(v: number) => void>();
  const calls: { method: string; args: unknown }[] = [];
  const base: Record<string, unknown> = {
    calls,
    version: 0,
    bump() {
      (self as StubEngine).version++;
      for (const l of listeners) l((self as StubEngine).version);
    },
    async call(method: string, args: unknown) {
      calls.push({ method, args });
      const fn = (self as any)[method];
      if (typeof fn === 'function') return fn(args);
      return { method, args };
    },
    async get_change_version() {
      return (self as StubEngine).version;
    },
    async get_profile() {
      return { full_name: 'Adv. Test' };
    },
    onChange(l: (v: number) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async getDocumentFile(id: string) {
      if (id !== 'doc-1') {
        const { EngineError } = await import('../../types');
        throw new EngineError('NOT_FOUND', 'Document not found');
      }
      return { path: '/tmp/doc-1.pdf', file_name: 'नोटिस report.pdf', mime_type: 'application/pdf', size_bytes: 1234 };
    },
    async addDocumentFromFile(a: any) {
      calls.push({ method: 'addDocumentFromFile', args: a });
      return { document_id: 'doc-new', storage_path: `${a.case_id}/x-${a.file_name}`, mime_type: a.mime_type ?? 'application/pdf', size_bytes: 10 };
    },
    async exportReport(req: any) {
      calls.push({ method: 'exportReport', args: req });
      return { path: '/tmp/r.xlsx', file_name: `${req.report}_2026-11-29.${req.format}`, mime_type: 'application/x' };
    },
    ...overrides,
  };
  const self = base as unknown as StubEngine;
  return self;
}
