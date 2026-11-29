import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES } from '@cms/shared';
import {
  createCategory,
  downloadDocument,
  getDocumentUrl,
  getSignedUrl,
  listDocuments,
  softDeleteDocument,
  restoreDocument,
  updateDocument,
  uploadDocument,
  validateUpload,
} from '../documents';
import { createMockClient } from './mockClient';

const CASE = '11111111-1111-4111-8111-111111111111';
const CAT = '33333333-3333-4333-8333-333333333333';

describe('validateUpload', () => {
  it('derives MIME from the extension and accepts a known explicit MIME', () => {
    expect(validateUpload('FIR copy.JPG', 10)).toBe('image/jpeg');
    expect(validateUpload('a.pdf', 10, 'application/pdf')).toBe('application/pdf');
    expect(validateUpload('a.pdf', 10, 'text/evil')).toBe('application/pdf');
  });
  it('accepts exactly 25 MB and rejects more', () => {
    expect(validateUpload('ok.pdf', MAX_UPLOAD_BYTES)).toBe('application/pdf');
    expect(() => validateUpload('big.pdf', MAX_UPLOAD_BYTES + 1)).toThrow(/too large/);
  });
  it.each(['virus.exe', 'notes.txt', 'noext', 'image.gif'])('rejects disallowed extension %s', (name) => {
    expect(() => validateUpload(name, 10)).toThrow(/File type not allowed/);
  });
  it('rejects empty files', () => {
    expect(() => validateUpload('a.pdf', 0)).toThrow(/empty/);
  });
});

describe('uploadDocument', () => {
  it('rejects files over 25 MB without uploading', async () => {
    const { client, calls } = createMockClient();
    const body = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'big.pdf', body })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.upload).toHaveLength(0);
  });

  it.each(['virus.exe', 'notes.txt', 'noext', 'image.gif'])('rejects disallowed extension %s', async (fileName) => {
    const { client, calls } = createMockClient();
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName, body: new Uint8Array(10) })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls.upload).toHaveLength(0);
  });

  it('rejects empty bodies and missing input', async () => {
    const { client, calls } = createMockClient();
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.pdf', body: new ArrayBuffer(0) })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'a.pdf' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.upload).toHaveLength(0);
  });

  it('passes trimmed name, derived MIME, body and progress to the transport; maps the result', async () => {
    const progress = (f: number) => void f;
    const body = new Blob([new Uint8Array(1234)]);
    const { client, calls } = createMockClient({
      upload: () => ({ document_id: 'doc-42', storage_path: `${CASE}/u-FIR.JPG`, mime_type: 'image/jpeg', size_bytes: 1234 }),
    });
    const res = await uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: ' FIR copy (1).JPG ', body, onProgress: progress });
    expect(calls.upload).toEqual([
      { caseId: CASE, categoryId: CAT, fileName: 'FIR copy (1).JPG', mimeType: 'image/jpeg', body, fileUri: undefined, move: undefined, onProgress: progress },
    ]);
    expect(res).toEqual({ documentId: 'doc-42', storagePath: `${CASE}/u-FIR.JPG`, mimeType: 'image/jpeg', sizeBytes: 1234 });
  });

  it('fileUri: validates the extension, and the size when sizeBytes is given', async () => {
    const { client, calls } = createMockClient();
    await uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'scan.pdf', fileUri: 'file:///cache/scan.pdf', move: true });
    expect(calls.upload[0]).toMatchObject({ fileUri: 'file:///cache/scan.pdf', move: true, mimeType: 'application/pdf', body: undefined });
    await expect(
      uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'scan.pdf', fileUri: 'file:///x', sizeBytes: MAX_UPLOAD_BYTES + 1 }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(uploadDocument(client, { caseId: CASE, categoryId: CAT, fileName: 'scan.exe', fileUri: 'file:///x' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls.upload).toHaveLength(1);
  });
});

describe('document metadata calls', () => {
  it('listDocuments maps flags', async () => {
    const { client, calls } = createMockClient({ call: () => [] });
    await listDocuments(client, CASE);
    await listDocuments(client, CASE, { includeDeleted: true });
    await listDocuments(client, CASE, { onlyDeleted: true });
    expect(calls.call).toEqual([
      { method: 'list_documents', args: { case_id: CASE } },
      { method: 'list_documents', args: { case_id: CASE, include_deleted: true } },
      { method: 'list_documents', args: { case_id: CASE, only_deleted: true } },
    ]);
  });

  it('createCategory validates and trims', async () => {
    const { client, calls } = createMockClient({ call: () => ({ id: 'c', name: 'Bills' }) });
    await expect(createCategory(client, ' x ')).rejects.toMatchObject({ code: 'VALIDATION' });
    await createCategory(client, '  Bills ');
    expect(calls.call).toEqual([{ method: 'create_category', args: { name: 'Bills' } }]);
  });

  it('updateDocument validates, skips empty patches and drops undefined', async () => {
    const { client, calls } = createMockClient();
    await expect(updateDocument(client, 'd1', { fileName: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await updateDocument(client, 'd1', {});
    await updateDocument(client, 'd1', { fileName: ' new.pdf ' });
    await updateDocument(client, 'd1', { categoryId: CAT });
    expect(calls.call).toEqual([
      { method: 'update_document', args: { p_document_id: 'd1', p_file_name: 'new.pdf' } },
      { method: 'update_document', args: { p_document_id: 'd1', p_category_id: CAT } },
    ]);
  });

  it('soft delete / restore', async () => {
    const { client, calls } = createMockClient();
    await softDeleteDocument(client, 'd1');
    await restoreDocument(client, 'd1');
    expect(calls.call.map((c) => [c.method, c.args])).toEqual([
      ['soft_delete_document', { p_document_id: 'd1' }],
      ['restore_document', { p_document_id: 'd1' }],
    ]);
  });

  it('getDocumentUrl / deprecated getSignedUrl use client.documentUrl with a document id', async () => {
    const { client, calls } = createMockClient();
    await expect(getDocumentUrl(client, 'd1', { download: true })).resolves.toBe('file:///docs/d1');
    await getSignedUrl(client, 'd2', 60, { download: 'name.pdf' });
    expect(calls.documentUrl).toEqual([
      { documentId: 'd1', opts: { download: true } },
      { documentId: 'd2', opts: { download: true } },
    ]);
  });

  it('downloadDocument is http-only', async () => {
    const { client } = createMockClient({ kind: 'local' });
    await expect(downloadDocument(client, 'd1')).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
