import {
  ALLOWED_UPLOAD_MIME,
  MAX_UPLOAD_BYTES,
  STORAGE_BUCKET,
  fileExtension,
  formatBytes,
  safeFileName,
  type CaseDocument,
  type DocumentCategory,
} from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, toCmsError } from './errors';
import { callRpc, db, requireUserId, run, uuid } from './internal';

// ---------------------------------------------------------------- categories

/** System categories (owner_id null) + the advocate's custom ones, by sort_order then name. */
export async function listCategories(client: CmsClient): Promise<DocumentCategory[]> {
  const { data } = await run<DocumentCategory[]>(
    db(client).from('document_categories').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true }),
  );
  return data ?? [];
}

export async function createCategory(client: CmsClient, name: string): Promise<DocumentCategory> {
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 100) throw new CmsError('VALIDATION', 'Category name must be 2–100 characters.');
  // owner_id is set by the DB (default auth.uid(); clients may only insert name/sort_order).
  try {
    const { data } = await run<DocumentCategory>(
      db(client).from('document_categories').insert({ name: clean }).select('*').single(),
    );
    return data;
  } catch (e) {
    const err = toCmsError(e);
    if (err.code === 'DUPLICATE') throw new CmsError('DUPLICATE', 'A category with this name already exists.', { detail: err.detail, sqlState: err.sqlState });
    throw err;
  }
}

// ---------------------------------------------------------------- documents

export type CaseDocumentWithCategory = CaseDocument & {
  category: Pick<DocumentCategory, 'id' | 'name' | 'code'> | null;
};

export interface ListDocumentsParams {
  /** Include soft-deleted (trash) rows. Default false. */
  includeDeleted?: boolean;
  /** Only soft-deleted rows (trash view). */
  onlyDeleted?: boolean;
}

export async function listDocuments(
  client: CmsClient,
  caseId: string,
  params: ListDocumentsParams = {},
): Promise<CaseDocumentWithCategory[]> {
  let q = db(client).from('case_documents').select('*, category:document_categories(id, name, code)').eq('case_id', caseId);
  if (params.onlyDeleted) q = q.not('deleted_at', 'is', null);
  else if (!params.includeDeleted) q = q.is('deleted_at', null);
  const { data } = await run<CaseDocumentWithCategory[]>(q.order('uploaded_at', { ascending: false }));
  return (data ?? []).map((d) => ({ ...d, category: Array.isArray(d.category) ? (d.category[0] ?? null) : d.category }));
}

export type UploadBody = Blob | ArrayBuffer | Uint8Array;

export interface UploadDocumentParams {
  caseId: string;
  categoryId: string;
  /** Original file name incl. extension; shown in the UI and used to derive the MIME type. */
  fileName: string;
  mimeType?: string;
  /**
   * File bytes. On React Native prefer ArrayBuffer/Uint8Array (e.g. base64-decode the result of
   * expo-file-system readAsStringAsync) — RN Blobs from fetch(uri) are known to upload as 0 bytes.
   */
  body: UploadBody;
  /**
   * Progress 0..1. supabase-js storage upload exposes no progress events, so this is only called
   * with 0 (start) and 1 (done). Mobile may implement real progress itself (e.g. expo-file-system
   * uploadAsync / TUS) against the same bucket + path, then call `registerUploadedDocument`.
   */
  onProgress?: (fraction: number) => void;
}

export interface UploadDocumentResult {
  documentId: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
}

function bodySize(body: UploadBody): number {
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  return (body as Blob).size;
}

const ALLOWED_MIME_VALUES = new Set(Object.values(ALLOWED_UPLOAD_MIME));

/** Validates name/size/type and returns the MIME type to store. Throws VALIDATION. */
export function validateUpload(fileName: string, sizeBytes: number, mimeType?: string): string {
  const ext = fileExtension(fileName);
  const derived = ALLOWED_UPLOAD_MIME[ext];
  if (!derived) {
    const allowed = Object.keys(ALLOWED_UPLOAD_MIME).map((e) => e.toUpperCase()).join(', ');
    throw new CmsError('VALIDATION', `File type not allowed. Allowed: ${allowed}.`, { detail: `extension "${ext}"` });
  }
  if (sizeBytes <= 0) throw new CmsError('VALIDATION', 'The file is empty.');
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    throw new CmsError('VALIDATION', `File is too large (${formatBytes(sizeBytes)}). Maximum is ${formatBytes(MAX_UPLOAD_BYTES)}.`, {
      detail: `size ${sizeBytes} > ${MAX_UPLOAD_BYTES}`,
    });
  }
  return mimeType && ALLOWED_MIME_VALUES.has(mimeType) ? mimeType : derived;
}

/** Storage object path: `${userId}/${caseId}/${uuid}-${safeFileName}` (first segment must equal auth.uid() for storage RLS). */
export function buildStoragePath(userId: string, caseId: string, fileName: string, id: string = uuid()): string {
  return `${userId}/${caseId}/${id}-${safeFileName(fileName)}`;
}

export interface RegisterDocumentParams {
  caseId: string;
  categoryId: string;
  fileName: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
}

/** rpc register_document — for callers that uploaded the object themselves. Returns the new document id. */
export async function registerUploadedDocument(client: CmsClient, p: RegisterDocumentParams): Promise<string> {
  return callRpc(client, 'register_document', {
    p_case_id: p.caseId,
    p_category_id: p.categoryId,
    p_file_name: p.fileName,
    p_storage_path: p.storagePath,
    p_mime_type: p.mimeType,
    p_size_bytes: p.sizeBytes,
  });
}

/**
 * rpc register_document for an object that is already in storage, with safe cleanup:
 *  - definitive server error (any CmsError code other than NETWORK) → the object is removed, the error rethrown;
 *  - NETWORK error (the RPC may or may not have committed) → case_documents is looked up by storage_path:
 *      row exists → its id is returned as success; no row → the object is removed and the error rethrown;
 *      lookup also fails → the object is left in place (the purge-trash orphan sweep removes it after 24 h)
 *      and the original error rethrown.
 * Use this after uploading yourself (e.g. XHR / expo-file-system with real progress).
 */
export async function finalizeUploadedDocument(client: CmsClient, p: RegisterDocumentParams): Promise<string> {
  const bucket = client.storage.from(STORAGE_BUCKET);
  const removeObject = async () => {
    try {
      await bucket.remove([p.storagePath]);
    } catch {
      /* best effort; the orphan sweep is the backstop */
    }
  };
  try {
    return await registerUploadedDocument(client, p);
  } catch (e) {
    const err = toCmsError(e);
    if (err.code !== 'NETWORK') {
      await removeObject();
      throw err;
    }
    let existingId: string | null;
    try {
      const { data } = await run<{ id: string } | null>(
        db(client).from('case_documents').select('id').eq('storage_path', p.storagePath).maybeSingle(),
      );
      existingId = data?.id ?? null;
    } catch {
      throw err; // still unreachable: keep the object, the orphan sweep will collect it if it stays unregistered
    }
    if (existingId) return existingId;
    await removeObject();
    throw err;
  }
}

/**
 * Validate → upload to STORAGE_BUCKET → rpc register_document (via `finalizeUploadedDocument`).
 * A definitive registration failure removes the uploaded object so no orphan files remain; a network failure
 * first checks whether the registration actually committed.
 */
export async function uploadDocument(client: CmsClient, params: UploadDocumentParams): Promise<UploadDocumentResult> {
  const fileName = params.fileName.trim();
  const sizeBytes = bodySize(params.body);
  const mimeType = validateUpload(fileName, sizeBytes, params.mimeType);
  const userId = await requireUserId(client);
  const storagePath = buildStoragePath(userId, params.caseId, fileName);
  const bucket = client.storage.from(STORAGE_BUCKET);

  params.onProgress?.(0);
  let up: { error: unknown };
  try {
    up = await bucket.upload(storagePath, params.body, { contentType: mimeType, upsert: false, cacheControl: '3600' });
  } catch (e) {
    throw toCmsError(e);
  }
  if (up.error) {
    const err = toCmsError(up.error);
    throw err.code === 'NETWORK' ? err : new CmsError('STORAGE', 'Upload failed. Please try again.', { detail: err.detail, cause: up.error });
  }

  const documentId = await finalizeUploadedDocument(client, {
    caseId: params.caseId,
    categoryId: params.categoryId,
    fileName,
    storagePath,
    mimeType,
    sizeBytes,
  });
  params.onProgress?.(1);
  return { documentId, storagePath, mimeType, sizeBytes };
}

/** Time-limited URL for viewing/downloading (default 5 minutes). Pass `download` to force attachment with that file name. */
export async function getSignedUrl(
  client: CmsClient,
  storagePath: string,
  expiresIn = 300,
  opts: { download?: string | boolean } = {},
): Promise<string> {
  const { data, error } = await client.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, expiresIn, opts.download !== undefined ? { download: opts.download } : undefined);
  if (error) throw toCmsError(error);
  if (!data?.signedUrl) throw new CmsError('STORAGE', 'Could not create a download link.');
  return data.signedUrl;
}

/**
 * Downloads the object as a Blob (web). On React Native prefer `getSignedUrl` +
 * expo-file-system downloadAsync, which streams to disk.
 */
export async function downloadDocument(client: CmsClient, storagePath: string): Promise<Blob> {
  const { data, error } = await client.storage.from(STORAGE_BUCKET).download(storagePath);
  if (error) throw toCmsError(error);
  if (!data) throw new CmsError('STORAGE', 'File not found.');
  return data;
}

export interface UpdateDocumentParams {
  fileName?: string;
  categoryId?: string;
}

/** Rename and/or recategorise (rpc update_document). Omitted fields are left unchanged. */
export async function updateDocument(client: CmsClient, documentId: string, p: UpdateDocumentParams): Promise<void> {
  const fileName = p.fileName?.trim();
  if (p.fileName !== undefined && (!fileName || fileName.length > 255)) {
    throw new CmsError('VALIDATION', 'File name must be 1–255 characters.');
  }
  if (fileName === undefined && p.categoryId === undefined) return;
  await callRpc(client, 'update_document', { p_document_id: documentId, p_file_name: fileName, p_category_id: p.categoryId });
}

export const renameDocument = (client: CmsClient, documentId: string, fileName: string): Promise<void> =>
  updateDocument(client, documentId, { fileName });

export const recategorizeDocument = (client: CmsClient, documentId: string, categoryId: string): Promise<void> =>
  updateDocument(client, documentId, { categoryId });

/** Move to trash (purged after TRASH_RETENTION_DAYS). */
export async function softDeleteDocument(client: CmsClient, documentId: string): Promise<void> {
  await callRpc(client, 'soft_delete_document', { p_document_id: documentId });
}

export async function restoreDocument(client: CmsClient, documentId: string): Promise<void> {
  await callRpc(client, 'restore_document', { p_document_id: documentId });
}
