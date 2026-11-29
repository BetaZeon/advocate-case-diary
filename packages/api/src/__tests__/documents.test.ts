import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES, STORAGE_BUCKET } from '@cms/shared';
import { uploadDocument } from '../documents';
import { createMockClient } from './mockClient';

const CASE = '11111111-1111-4111-8111-111111111111';
const CAT = '33333333-3333-4333-8333-333333333333';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uploadDocument', () => {
  it('rejects files over 25 MB without uploading', async () => {
    const { client, calls } = createMockClient();
    const body = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'big.pdf', body })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.upload).toHaveLength(0);
  });

  it('accepts exactly 25 MB', async () => {
    const { client } = createMockClient({ rpc: () => ({ data: 'doc-1', error: null }) });
    const body = new Uint8Array(MAX_UPLOAD_BYTES);
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'ok.pdf', body })).resolves.toMatchObject({ documentId: 'doc-1' });
  });

  it.each(['virus.exe', 'notes.txt', 'noext', 'image.gif'])('rejects disallowed extension %s', async (fileName) => {
    const { client, calls } = createMockClient();
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName, body: new Uint8Array(10) })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls.upload).toHaveLength(0);
  });

  it('rejects empty files', async () => {
    const { client } = createMockClient();
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.pdf', body: new ArrayBuffer(0) })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
  });

  it('builds `${userId}/${caseId}/${uuid}-${safeName}`, derives MIME, registers, reports progress', async () => {
    const progress: number[] = [];
    const { client, calls } = createMockClient({ userId: 'user-9', rpc: () => ({ data: 'doc-42', error: null }) });
    const res = await uploadDocument(client, {
      caseId: CASE,
      categoryId: CAT,
      fileName: 'FIR copy (1).JPG',
      body: new Blob([new Uint8Array(1234)]),
      onProgress: (p) => progress.push(p),
    });
    const up = calls.upload[0]!;
    expect(up.bucket).toBe(STORAGE_BUCKET);
    const [uid, cid, last] = up.path.split('/');
    expect(uid).toBe('user-9');
    expect(cid).toBe(CASE);
    expect(UUID_RE.test(last!.slice(0, 36))).toBe(true);
    expect(last!.slice(36)).toBe('-FIR_copy_1_.JPG');
    expect(up.opts).toMatchObject({ contentType: 'image/jpeg', upsert: false });
    expect(calls.rpc).toEqual([
      {
        name: 'register_document',
        args: {
          p_case_id: CASE,
          p_category_id: CAT,
          p_file_name: 'FIR copy (1).JPG',
          p_storage_path: up.path,
          p_mime_type: 'image/jpeg',
          p_size_bytes: 1234,
        },
      },
    ]);
    expect(res).toEqual({ documentId: 'doc-42', storagePath: up.path, mimeType: 'image/jpeg', sizeBytes: 1234 });
    expect(progress).toEqual([0, 1]);
  });

  it('removes the uploaded object when register_document fails (no orphans)', async () => {
    const { client, calls } = createMockClient({
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'NOT_FOUND: case not found' } }),
    });
    await expect(
      uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.pdf', body: new Uint8Array(5) }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls.upload).toHaveLength(1);
    expect(calls.remove).toEqual([{ bucket: STORAGE_BUCKET, paths: [calls.upload[0]!.path] }]);
  });

  it('maps a storage upload error to STORAGE and does not register', async () => {
    const { client, calls } = createMockClient({
      upload: () => ({ data: null, error: { __isStorageError: true, name: 'StorageApiError', message: 'Bucket not found' } }),
    });
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.docx', body: new Uint8Array(5) })).rejects.toMatchObject({
      code: 'STORAGE',
    });
    expect(calls.rpc).toHaveLength(0);
  });

  it('requires a session', async () => {
    const { client } = createMockClient({ userId: null });
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.pdf', body: new Uint8Array(5) })).rejects.toMatchObject({
      code: 'AUTH',
    });
  });
});
