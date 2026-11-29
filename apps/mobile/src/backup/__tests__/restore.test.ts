import type { BackupManifest } from '../format';
import { joinUri, RestoreError, swapInRestoredData, verifyStaging, type SwapFs, type VerifyFs } from '../restore';

/** In-memory fs: keys are URIs; a "directory" is any prefix. */
class MemFs implements SwapFs, VerifyFs {
  files = new Map<string, string>();
  dirs = new Set<string>();
  failMoveTo: string | null = null;
  put(uri: string, content: string) {
    this.files.set(uri, content);
  }
  exists(uri: string) {
    return this.files.has(uri) || this.dirs.has(uri) || [...this.files.keys()].some((k) => k.startsWith(`${uri}/`));
  }
  move(from: string, to: string) {
    if (this.failMoveTo === to) {
      this.failMoveTo = null; // one-shot
      throw new Error(`disk error moving to ${to}`);
    }
    if (this.exists(to)) throw new Error(`exists: ${to}`);
    if (!this.exists(from)) throw new Error(`missing: ${from}`);
    for (const [k, v] of [...this.files]) {
      if (k === from || k.startsWith(`${from}/`)) {
        this.files.delete(k);
        this.files.set(to + k.slice(from.length), v);
      }
    }
    if (this.dirs.delete(from)) this.dirs.add(to);
  }
  remove(uri: string) {
    for (const k of [...this.files.keys()]) if (k === uri || k.startsWith(`${uri}/`)) this.files.delete(k);
    for (const d of [...this.dirs]) if (d === uri || d.startsWith(`${uri}/`)) this.dirs.delete(d);
  }
  mkdirp(uri: string) {
    this.dirs.add(uri);
  }
  size(uri: string) {
    const v = this.files.get(uri);
    return v === undefined ? -1 : v.length;
  }
  async sha256(uri: string) {
    return `sha:${this.files.get(uri)}`.padEnd(64, '0').slice(0, 64);
  }
}

const sha = (content: string) => `sha:${content}`.padEnd(64, '0').slice(0, 64);

const manifest = (docs: Record<string, string>, db = 'NEWDB'): BackupManifest => ({
  format: 'case-diary-backup',
  version: 1,
  created_at: '2026-11-29T00:00:00Z',
  app_version: '1',
  schema_version: 1,
  db_file: 'cms.db',
  db_size: db.length,
  db_sha256: sha(db),
  documents: Object.entries(docs).map(([key, c]) => ({ key, size: c.length, sha256: sha(c) })),
  counts: { cases: 1, documents: Object.keys(docs).length },
});

describe('verifyStaging', () => {
  const staging = { dbUri: 'file:///st/cms.db', docsUri: 'file:///st/documents/' };

  it('passes a good staging folder', async () => {
    const fs = new MemFs();
    fs.put(staging.dbUri, 'NEWDB');
    fs.put(joinUri(staging.docsUri, 'c/1-a.pdf'), 'AAA');
    expect(await verifyStaging(manifest({ 'c/1-a.pdf': 'AAA' }), staging, fs)).toEqual({ missing: [], damaged: [] });
  });

  it('aborts on a damaged database', async () => {
    const fs = new MemFs();
    fs.put(staging.dbUri, 'BADDB');
    await expect(verifyStaging(manifest({}), staging, fs)).rejects.toThrow(/database is damaged/);
    await expect(verifyStaging(manifest({}), { ...staging, dbUri: 'file:///none' }, fs)).rejects.toThrow(/missing/);
  });

  it('reports missing and damaged documents and removes damaged ones', async () => {
    const fs = new MemFs();
    fs.put(staging.dbUri, 'NEWDB');
    fs.put(joinUri(staging.docsUri, 'c/1-a.pdf'), 'XXX'); // same size, wrong hash
    fs.put(joinUri(staging.docsUri, 'c/2-b.pdf'), 'BB'); // wrong size
    const r = await verifyStaging(manifest({ 'c/1-a.pdf': 'AAA', 'c/2-b.pdf': 'BBB', 'c/3-c.pdf': 'C' }), staging, fs);
    expect(r).toEqual({ missing: ['c/3-c.pdf'], damaged: ['c/1-a.pdf', 'c/2-b.pdf'] });
    expect(fs.exists(joinUri(staging.docsUri, 'c/1-a.pdf'))).toBe(false);
  });
});

describe('swapInRestoredData', () => {
  const paths = {
    stagingDb: 'file:///st/cms.db',
    stagingDocs: 'file:///st/documents',
    safetyDir: 'file:///state/pre-restore',
    liveDb: 'file:///sqlite/cms.db',
    liveDocs: 'file:///files/documents/',
  };

  function world() {
    const fs = new MemFs();
    fs.put('file:///sqlite/cms.db', 'OLDDB');
    fs.put('file:///sqlite/cms.db-wal', 'OLDWAL');
    fs.put('file:///files/documents/c/old.pdf', 'OLD');
    fs.put('file:///st/cms.db', 'NEWDB');
    fs.put('file:///st/documents/c/new.pdf', 'NEW');
    fs.put('file:///state/pre-restore/stale.db', 'STALE');
    const log: string[] = [];
    let quick = 'ok';
    const deps = {
      closeEngine: () => void log.push('close'),
      reopenEngine: () => {
        log.push(`reopen:${fs.files.get('file:///sqlite/cms.db')}`);
        return { db: { get: () => ({ quick_check: quick }) } } as never;
      },
    };
    return { fs, log, deps, setQuick: (q: string) => (quick = q) };
  }

  it('moves current data to the safety folder and the staged data into place', () => {
    const { fs, log, deps } = world();
    swapInRestoredData(deps, fs, paths);
    expect(log).toEqual(['close', 'reopen:NEWDB']);
    expect(fs.files.get('file:///sqlite/cms.db')).toBe('NEWDB');
    expect(fs.exists('file:///sqlite/cms.db-wal')).toBe(false);
    expect(fs.files.get('file:///files/documents/c/new.pdf')).toBe('NEW');
    expect(fs.exists('file:///files/documents/c/old.pdf')).toBe(false);
    expect(fs.files.get('file:///state/pre-restore/cms.db')).toBe('OLDDB');
    expect(fs.files.get('file:///state/pre-restore/cms.db-wal')).toBe('OLDWAL');
    expect(fs.files.get('file:///state/pre-restore/documents/c/old.pdf')).toBe('OLD');
    expect(fs.exists('file:///state/pre-restore/stale.db')).toBe(false);
  });

  it('creates an empty documents folder when the backup has none', () => {
    const { fs, deps } = world();
    fs.remove('file:///st/documents');
    swapInRestoredData(deps, fs, paths);
    expect(fs.dirs.has('file:///files/documents')).toBe(true);
  });

  it('rolls back when the restored database fails its integrity check', () => {
    const { fs, log, deps, setQuick } = world();
    setQuick('*** in database main *** page 3 is never used');
    let err: unknown;
    try {
      swapInRestoredData(deps, fs, paths);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RestoreError);
    expect((err as RestoreError).rolledBack).toBe(true);
    expect((err as Error).message).toMatch(/previous data was put back/);
    expect(log).toEqual(['close', 'reopen:NEWDB', 'close', 'reopen:OLDDB']);
    expect(fs.files.get('file:///sqlite/cms.db')).toBe('OLDDB');
    expect(fs.files.get('file:///sqlite/cms.db-wal')).toBe('OLDWAL');
    expect(fs.files.get('file:///files/documents/c/old.pdf')).toBe('OLD');
    expect(fs.exists('file:///files/documents/c/new.pdf')).toBe(false);
  });

  it('rolls back when a move fails half-way', () => {
    const { fs, log, deps } = world();
    fs.failMoveTo = 'file:///files/documents';
    expect(() => swapInRestoredData(deps, fs, paths)).toThrow(/put back/);
    expect(log).toEqual(['close', 'close', 'reopen:OLDDB']);
    expect(fs.files.get('file:///sqlite/cms.db')).toBe('OLDDB');
    expect(fs.files.get('file:///files/documents/c/old.pdf')).toBe('OLD');
  });

  it('rolls back when reopening throws (e.g. migration error)', () => {
    const { fs, deps } = world();
    let n = 0;
    const d = {
      ...deps,
      reopenEngine: () => {
        if (n++ === 0) throw new Error('migration failed');
        return deps.reopenEngine();
      },
    };
    expect(() => swapInRestoredData(d, fs, paths)).toThrow(/migration failed.*put back/);
    expect(fs.files.get('file:///sqlite/cms.db')).toBe('OLDDB');
  });

  it('refuses to start without a staged database', () => {
    const { fs, log, deps } = world();
    fs.remove('file:///st/cms.db');
    expect(() => swapInRestoredData(deps, fs, paths)).toThrow(/missing/);
    expect(log).toEqual([]);
  });
});
