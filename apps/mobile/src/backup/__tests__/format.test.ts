import { backupFileName, buildManifest, BackupFormatError, formatBytes, isSafeKey, manifestTotalBytes, parseManifest, snapshotIdFor } from '../format';

const SHA = 'a'.repeat(64);
const base = () =>
  buildManifest({
    createdAt: new Date('2026-11-29T05:04:03.123Z'),
    appVersion: '1.0.0',
    schemaVersion: 1,
    dbFile: 'cms.db',
    dbSize: 4096,
    dbSha256: SHA.toUpperCase(),
    documents: [
      { key: 'c2/u2-b.pdf', size: 10, sha256: 'B'.repeat(64) },
      { key: 'c1/u1-a.pdf', size: 5 },
      { key: 'c1/u1-a.pdf', size: 5 },
    ],
    counts: { cases: 2, documents: 2 },
  });

describe('buildManifest', () => {
  it('sorts, de-duplicates and lower-cases hashes', () => {
    const m = base();
    expect(m.format).toBe('case-diary-backup');
    expect(m.version).toBe(1);
    expect(m.created_at).toBe('2026-11-29T05:04:03.123Z');
    expect(m.db_sha256).toBe(SHA);
    expect(m.documents).toEqual([
      { key: 'c1/u1-a.pdf', size: 5 },
      { key: 'c2/u2-b.pdf', size: 10, sha256: 'b'.repeat(64) },
    ]);
    expect(manifestTotalBytes(m)).toBe(4096 + 15);
  });

  it('refuses unsafe keys', () => {
    expect(() =>
      buildManifest({ ...{ createdAt: new Date(), appVersion: '', schemaVersion: 1, dbFile: 'x', dbSize: 1, dbSha256: SHA, counts: { cases: 0, documents: 0 } }, documents: [{ key: '../etc/passwd', size: 1 }] }),
    ).toThrow(BackupFormatError);
  });
});

describe('parseManifest', () => {
  it('round-trips JSON', () => {
    const m = base();
    expect(parseManifest(JSON.stringify(m))).toEqual(m);
  });

  it.each([
    ['not json', '{', /not valid JSON/],
    ['other format', { format: 'zip' }, /not a Case Diary backup/],
    ['newer version', { ...base(), version: 2 }, /newer version/],
    ['bad hash', { ...base(), db_sha256: 'xyz' }, /damaged/],
    ['unsafe key', { ...base(), documents: [{ key: 'a/../../b', size: 1 }] }, /damaged/],
    ['negative size', { ...base(), documents: [{ key: 'a/b', size: -1 }] }, /damaged/],
    ['duplicate key', { ...base(), documents: [{ key: 'a/b', size: 1 }, { key: 'a/b', size: 1 }] }, /twice/],
  ])('rejects %s', (_n, input, re) => {
    expect(() => parseManifest(input)).toThrow(re);
  });

  it('rejects a backup from a newer database schema', () => {
    expect(() => parseManifest({ ...base(), schema_version: 3 }, { maxSchemaVersion: 2 })).toThrow(/newer version/);
    expect(parseManifest({ ...base(), schema_version: 2 }, { maxSchemaVersion: 2 }).schema_version).toBe(2);
  });
});

describe('helpers', () => {
  it('isSafeKey', () => {
    expect(isSafeKey('case/uuid-file.pdf')).toBe(true);
    for (const k of ['', '/abs', 'a//b', 'a/./b', 'a/../b', 'a\\b', 'a/']) expect(isSafeKey(k)).toBe(false);
  });
  it('snapshot ids sort by time', () => {
    expect(snapshotIdFor(new Date('2026-11-29T05:04:03.999Z'))).toBe('20261129-050403');
    expect(snapshotIdFor(new Date('2026-01-02T00:00:00Z')) < snapshotIdFor(new Date('2026-01-10T00:00:00Z'))).toBe(true);
  });
  it('backup file name', () => {
    expect(backupFileName(new Date(2026, 10, 9, 7, 5))).toBe('CaseDiary-2026-11-09-0705.cdbackup');
  });
  it('formatBytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024 * 1024 * 1.25)).toBe('1.3 GB');
  });
});
