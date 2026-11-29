import { createLocalClient, listDocuments, uploadDocument } from '@cms/api';
import { createEngine, seedDemo } from '@cms/engine';
import { memoryFileStore } from '@/engine/__tests__/memoryFileStore';
import { openMemoryDb } from '@/engine/__tests__/nodeSqlite';
import { createSqliteDriver } from '@/engine/sqliteDriver';
import { finalFileName, toUploadParams } from '../upload';


const pdf = { uri: 'file:///cache/scans/123-Scan.pdf', name: 'Scan 01-01-2026 1010.pdf', mimeType: 'application/pdf', size: 4, temporary: true };

describe('upload mapping', () => {
  it('keeps the extension when renaming and strips slashes', () => {
    expect(finalFileName(pdf)).toBe('Scan 01-01-2026 1010.pdf');
    expect(finalFileName(pdf, ' Vakalatnama / signed ')).toBe('Vakalatnama - signed.pdf');
  });

  it('temporary files (scans, photos, picker cache copies) are moved; others copied', () => {
    expect(toUploadParams(pdf, { caseId: 'c', categoryId: 'k', renamed: 'Notice' })).toEqual({
      caseId: 'c',
      categoryId: 'k',
      fileName: 'Notice.pdf',
      mimeType: 'application/pdf',
      fileUri: pdf.uri,
      sizeBytes: 4,
      move: true,
    });
    expect(toUploadParams({ ...pdf, temporary: false, size: undefined }, { caseId: 'c', categoryId: 'k' })).toMatchObject({ move: false, fileName: pdf.name });
    expect(toUploadParams({ ...pdf, size: undefined }, { caseId: 'c', categoryId: 'k' })).not.toHaveProperty('sizeBytes');
  });

  it('end to end: picked file → local client → engine document storage', async () => {
    const sources = new Map([['/cache/scans/123-Scan.pdf', new Uint8Array([37, 80, 68, 70])]]);
    const files = memoryFileStore(sources);
    const engine = createEngine({ db: createSqliteDriver(openMemoryDb()), files });
    await seedDemo(engine);
    const client = createLocalClient(engine);
    const [first] = (await engine.list_queue({ queue: 'all', page_size: 1 })).rows;
    const cats = await engine.list_categories({});
    const cat = cats.find((c) => c.code === 'other_documents') ?? cats[0]!;

    const res = await uploadDocument(client, toUploadParams(pdf, { caseId: first!.id, categoryId: cat.id, renamed: 'Court notice' }));
    expect(res.mimeType).toBe('application/pdf');
    expect(res.sizeBytes).toBe(4);
    expect(sources.size).toBe(0); // moved, not copied
    expect(files.data.get(res.storagePath)).toEqual(new Uint8Array([37, 80, 68, 70]));
    const docs = await listDocuments(client, first!.id);
    expect(docs.map((d) => d.file_name)).toContain('Court notice.pdf');
  });
});
