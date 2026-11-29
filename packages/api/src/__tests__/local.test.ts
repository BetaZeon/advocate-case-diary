import { describe, expect, it, vi } from 'vitest';
import type { UploadResult } from '@cms/shared';
import { createLocalClient, type LocalEngine } from '../local';
import { CmsError } from '../errors';
import { getCase } from '../cases';
import { uploadDocument } from '../documents';
import { exportReport } from '../reports';
import { engineError } from './mockClient';

const RESULT: UploadResult = { document_id: 'doc-1', storage_path: 'c1/u-a.pdf', mime_type: 'application/pdf', size_bytes: 3 };

function fakeEngine(over: Partial<LocalEngine> = {}) {
  const listeners = new Set<(v: number) => void>();
  const engine = {
    call: vi.fn(async (method: string, args: unknown) => ({ method, args })),
    addDocumentFromFile: vi.fn(async () => RESULT),
    addDocumentFromBytes: vi.fn(async () => RESULT),
    getDocumentFile: vi.fn(async () => ({ path: '/data/docs/c1/u-a b.pdf', file_name: 'a b.pdf', mime_type: 'application/pdf', size_bytes: 3 })),
    exportReport: vi.fn(async () => ({ path: '/tmp/ageing.pdf', file_name: 'ageing.pdf', mime_type: 'application/pdf' })),
    onChange: vi.fn((l: (v: number) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }),
    ...over,
  };
  return { engine: engine as unknown as LocalEngine & typeof engine, emit: (v: number) => listeners.forEach((l) => l(v)), listeners };
}

describe('createLocalClient', () => {
  it('call forwards to engine.call', async () => {
    const { engine } = fakeEngine();
    const client = createLocalClient(engine);
    expect(client.kind).toBe('local');
    await expect(client.call('get_case', { id: 'x' })).resolves.toEqual({ method: 'get_case', args: { id: 'x' } });
    expect(engine.call).toHaveBeenCalledWith('get_case', { id: 'x' });
  });

  it('maps EngineError → CmsError with the same code/message/detail', async () => {
    const { engine } = fakeEngine({
      call: vi.fn(async () => {
        throw engineError('NOT_FOUND', 'Case not found.', 'id=x');
      }) as never,
    });
    const err = await getCase(createLocalClient(engine), 'x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'Case not found.', detail: 'id=x' });
  });

  it('upload from fileUri strips file://, decodes, and copies by default', async () => {
    const { engine } = fakeEngine();
    const progress: number[] = [];
    const client = createLocalClient(engine);
    const res = await client.uploadDocument({
      caseId: 'c1',
      categoryId: 'k1',
      fileName: 'a b.pdf',
      mimeType: 'application/pdf',
      fileUri: 'file:///data/user/0/cache/a%20b.pdf',
      onProgress: (f) => progress.push(f),
    });
    expect(res).toBe(RESULT);
    expect(engine.addDocumentFromFile).toHaveBeenCalledWith({
      case_id: 'c1',
      category_id: 'k1',
      file_name: 'a b.pdf',
      mime_type: 'application/pdf',
      source_path: '/data/user/0/cache/a b.pdf',
      move: false,
    });
    expect(progress).toEqual([0, 1]);
  });

  it('move: client option default, per-call override', async () => {
    const { engine } = fakeEngine();
    const client = createLocalClient(engine, { moveUploads: true });
    await client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', fileUri: '/plain/path.pdf' });
    await client.uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', fileUri: '/plain/path.pdf', move: false });
    expect(vi.mocked(engine.addDocumentFromFile).mock.calls.map((c) => (c as unknown as [{ move: boolean; source_path: string }])[0])).toEqual([
      expect.objectContaining({ move: true, source_path: '/plain/path.pdf' }),
      expect.objectContaining({ move: false }),
    ]);
  });

  it.each([
    ['Uint8Array', new Uint8Array([1, 2, 3])],
    ['ArrayBuffer', new Uint8Array([1, 2, 3]).buffer],
    ['Blob', new Blob([new Uint8Array([1, 2, 3])])],
  ])('upload from %s body → addDocumentFromBytes', async (_n, body) => {
    const { engine } = fakeEngine();
    await createLocalClient(engine).uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', body });
    const arg = (vi.mocked(engine.addDocumentFromBytes).mock.calls[0] as unknown as [{ bytes: Uint8Array; case_id: string }])[0];
    expect(arg.case_id).toBe('c');
    expect(Array.from(arg.bytes)).toEqual([1, 2, 3]);
    expect(engine.addDocumentFromFile).not.toHaveBeenCalled();
  });

  it('uploadDocument wrapper returns the camelCase result', async () => {
    const { engine } = fakeEngine();
    await expect(
      uploadDocument(createLocalClient(engine), { caseId: 'c1', categoryId: 'k', fileName: 'a.pdf', fileUri: 'file:///x/a.pdf', sizeBytes: 3 }),
    ).resolves.toEqual({ documentId: 'doc-1', storagePath: 'c1/u-a.pdf', mimeType: 'application/pdf', sizeBytes: 3 });
  });

  it('upload STORAGE errors from the engine are mapped', async () => {
    const { engine } = fakeEngine({
      addDocumentFromFile: vi.fn(async () => {
        throw engineError('STORAGE', 'Source file not found.');
      }) as never,
    });
    await expect(
      createLocalClient(engine).uploadDocument({ caseId: 'c', categoryId: 'k', fileName: 'a.pdf', fileUri: '/x' }),
    ).rejects.toMatchObject({ code: 'STORAGE', message: 'Source file not found.' });
  });

  it('documentUrl returns a file:// URI', async () => {
    const { engine } = fakeEngine();
    await expect(createLocalClient(engine).documentUrl('d1')).resolves.toBe('file:///data/docs/c1/u-a%20b.pdf');
    expect(engine.getDocumentFile).toHaveBeenCalledWith('d1');
  });

  it('exportReport needs a platform and returns path + uri', async () => {
    const { engine } = fakeEngine();
    await expect(exportReport(createLocalClient(engine), { report: 'ageing', format: 'pdf' })).rejects.toMatchObject({ code: 'STORAGE' });
    const platform = { writeTempFile: async () => '/tmp/x' };
    const out = await exportReport(createLocalClient(engine, { platform }), { report: 'ageing', format: 'pdf' });
    expect(engine.exportReport).toHaveBeenCalledWith({ report: 'ageing', format: 'pdf' }, platform);
    expect(out).toEqual({ fileName: 'ageing.pdf', mimeType: 'application/pdf', path: '/tmp/ageing.pdf', uri: 'file:///tmp/ageing.pdf' });
  });

  it('subscribeChanges uses engine.onChange', () => {
    const { engine, emit, listeners } = fakeEngine();
    const client = createLocalClient(engine);
    const seen: number[] = [];
    const off = client.subscribeChanges((v) => seen.push(v));
    emit(4);
    off();
    emit(5);
    expect(seen).toEqual([4]);
    expect(listeners.size).toBe(0);
  });

  it('auth is always unlocked; pair is rejected', async () => {
    const { engine } = fakeEngine();
    const client = createLocalClient(engine);
    expect(client.auth.getState()).toBe('unlocked');
    expect(client.auth.isPaired()).toBe(true);
    await expect(client.auth.checkSession()).resolves.toBe('unlocked');
    await expect(client.auth.pair('123456')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(client.auth.logout()).resolves.toBeUndefined();
  });
});
