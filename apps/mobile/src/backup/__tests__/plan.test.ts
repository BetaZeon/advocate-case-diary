import { decodeKeyProps, encodeKeyProps, groupSnapshots, planDocumentDeletes, planDocumentUploads, planRetention, type RemoteSnapshotFile } from '../plan';

describe('planDocumentUploads', () => {
  it('uploads only documents missing on Drive and replaces wrong-size / duplicate copies', () => {
    const local = [
      { key: 'c/1-a.pdf', size: 10 },
      { key: 'c/2-b.pdf', size: 20 },
      { key: 'c/3-c.pdf', size: 30 },
    ];
    const remote = [
      { id: 'A', key: 'c/1-a.pdf', size: 10 },
      { id: 'A2', key: 'c/1-a.pdf', size: 10 }, // duplicate
      { id: 'B', key: 'c/2-b.pdf', size: 7 }, // interrupted upload
      { id: 'Z', key: 'c/9-gone.pdf', size: 5 }, // deleted on the phone
    ];
    const p = planDocumentUploads(local, remote);
    expect(p.upload.map((d) => d.key)).toEqual(['c/2-b.pdf', 'c/3-c.pdf']);
    expect(p.replace.map((r) => r.id).sort()).toEqual(['A2', 'B']);
    expect([...p.keep.keys()].sort()).toEqual(['c/1-a.pdf', 'c/9-gone.pdf']);
  });

  it('uploads nothing when Drive is up to date', () => {
    const p = planDocumentUploads([{ key: 'k/1', size: 1 }], [{ id: 'x', key: 'k/1', size: 1 }]);
    expect(p.upload).toEqual([]);
    expect(p.replace).toEqual([]);
  });
});

describe('planDocumentDeletes', () => {
  it('deletes only documents no retained snapshot references', () => {
    const kept = [
      { id: '1', key: 'a', size: 1 },
      { id: '2', key: 'b', size: 1 },
      { id: '3', key: 'c', size: 1 },
    ];
    expect(planDocumentDeletes(kept, new Set(['a', 'c'])).map((d) => d.id)).toEqual(['2']);
  });
});

const files = (ids: string[], incomplete: string[] = []): RemoteSnapshotFile[] =>
  ids.flatMap((s) => [
    { id: `db-${s}`, role: 'db' as const, snapshotId: s, size: 1 },
    ...(incomplete.includes(s) ? [] : [{ id: `m-${s}`, role: 'manifest' as const, snapshotId: s, size: 1 }]),
  ]);

describe('retention', () => {
  it('keeps the newest 7 complete snapshots', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `202611${String(10 + i)}-000000`);
    const { retain, remove } = planRetention(groupSnapshots(files(ids)), 7);
    expect(retain.map((s) => s.snapshotId)).toEqual(ids.slice(3).reverse());
    expect(remove.map((s) => s.snapshotId).sort()).toEqual(ids.slice(0, 3));
  });

  it('removes incomplete snapshots (failed runs) but protects the one in progress', () => {
    const ids = ['20261101-000000', '20261102-000000', '20261103-000000', '20261104-000000'];
    const snaps = groupSnapshots(files(ids, ['20261102-000000', '20261104-000000']));
    const { retain, remove } = planRetention(snaps, 7, '20261104-000000');
    expect(retain.map((s) => s.snapshotId)).toEqual(['20261103-000000', '20261101-000000']);
    expect(remove.map((s) => s.snapshotId)).toEqual(['20261102-000000']);
  });

  it('never removes anything with fewer than 7 complete snapshots', () => {
    const { remove } = planRetention(groupSnapshots(files(['20261101-000000', '20261102-000000'])), 7);
    expect(remove).toEqual([]);
  });
});

describe('appProperties key encoding', () => {
  it('splits long keys into ≤100-char chunks and decodes them back', () => {
    const key = `${'c'.repeat(36)}/${'u'.repeat(36)}-${'n'.repeat(120)}.pdf`;
    const props = encodeKeyProps(key);
    expect(Object.keys(props)).toEqual(['k0', 'k1']);
    for (const [k, v] of Object.entries(props)) expect(k.length + v.length).toBeLessThanOrEqual(124);
    expect(decodeKeyProps({ ...props, cdRole: 'doc' })).toBe(key);
    expect(decodeKeyProps({ cdRole: 'doc' })).toBeNull();
    expect(decodeKeyProps(undefined)).toBeNull();
  });
});
