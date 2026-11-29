import {
  ALLOWED_UPLOAD_MIME,
  MAX_UPLOAD_BYTES,
  fileExtension,
  formatBytes,
  type CaseDocumentWithCategory,
  type DocumentCategory,
} from '@cms/shared';
import type { CmsClient, DocumentUrlOptions, UploadBody } from './client';
import { CmsError, toCmsError } from './errors';
import { call } from './internal';

export type { CaseDocumentWithCategory, DocumentUrlOptions, UploadBody };

// ---------------------------------------------------------------- categories

/** System categories first (by sort_order), then the advocate's custom ones by name. */
export async function listCategories(client: CmsClient): Promise<DocumentCategory[]> {
  return call(client, 'list_categories', {});
}

export async function createCategory(client: CmsClient, name: string): Promise<DocumentCategory> {
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 100) throw new CmsError('VALIDATION', 'Category name must be 2–100 characters.');
  return call(client, 'create_category', { name: clean });
}

// ---------------------------------------------------------------- documents

export interface ListDocumentsParams {
  /** Include soft-deleted (trash) rows. Default false. */
  includeDeleted?: boolean;
  /** Only soft-deleted rows (trash view). */
  onlyDeleted?: boolean;
}

/** Newest first (engine `list_documents`). */
export async function listDocuments(
  client: CmsClient,
  caseId: string,
  params: ListDocumentsParams = {},
): Promise<CaseDocumentWithCategory[]> {
  return call(client, 'list_documents', {
    case_id: caseId,
    include_deleted: params.includeDeleted ? true : undefined,
    only_deleted: params.onlyDeleted ? true : undefined,
  });
}

export interface UploadDocumentParams {
  caseId: string;
  categoryId: string;
  /** Original file name incl. extension; shown in the UI and used to derive the MIME type. */
  fileName: string;
  mimeType?: string;
  /** File bytes (web; or in-memory bytes on the phone). One of `body` / `fileUri` is required. */
  body?: UploadBody;
  /** Phone only: file path or file:// URI (picker / camera result). The engine copies (or moves) it into storage. */
  fileUri?: string;
  /** Size of the `fileUri` file when known (e.g. picker `size`) so the 25 MB limit is checked before importing. */
  sizeBytes?: number;
  /** Phone only: move the source file instead of copying it (default: the local client's `moveUploads`). */
  move?: boolean;
  /** Progress 0..1. Web (XMLHttpRequest) reports real progress; the phone reports 0 and 1. */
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

/** Validates the extension and returns the MIME type to store. Throws VALIDATION. */
function validateUploadType(fileName: string, mimeType?: string): string {
  const ext = fileExtension(fileName);
  const derived = ALLOWED_UPLOAD_MIME[ext];
  if (!derived) {
    const allowed = Object.keys(ALLOWED_UPLOAD_MIME).map((e) => e.toUpperCase()).join(', ');
    throw new CmsError('VALIDATION', `File type not allowed. Allowed: ${allowed}.`, { detail: `extension "${ext}"` });
  }
  return mimeType && ALLOWED_MIME_VALUES.has(mimeType) ? mimeType : derived;
}

/** Validates name/size/type and returns the MIME type to store. Throws VALIDATION. */
export function validateUpload(fileName: string, sizeBytes: number, mimeType?: string): string {
  const mime = validateUploadType(fileName, mimeType);
  if (sizeBytes <= 0) throw new CmsError('VALIDATION', 'The file is empty.');
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    throw new CmsError('VALIDATION', `File is too large (${formatBytes(sizeBytes)}). Maximum is ${formatBytes(MAX_UPLOAD_BYTES)}.`, {
      detail: `size ${sizeBytes} > ${MAX_UPLOAD_BYTES}`,
    });
  }
  return mime;
}

/**
 * Validate → upload through the transport. Web: raw-body POST /api/upload (real progress via XHR). Phone: `fileUri`
 * → engine.addDocumentFromFile, `body` → engine.addDocumentFromBytes. A `jawabdawa_draft` upload auto-sets prepared.
 */
export async function uploadDocument(client: CmsClient, params: UploadDocumentParams): Promise<UploadDocumentResult> {
  const fileName = params.fileName.trim();
  if (!fileName || fileName.length > 255) throw new CmsError('VALIDATION', 'File name must be 1–255 characters.');
  let mimeType: string;
  if (params.body !== undefined) mimeType = validateUpload(fileName, bodySize(params.body), params.mimeType);
  else if (params.fileUri) {
    mimeType =
      params.sizeBytes !== undefined ? validateUpload(fileName, params.sizeBytes, params.mimeType) : validateUploadType(fileName, params.mimeType);
  } else throw new CmsError('VALIDATION', 'Choose a file to upload.');

  try {
    const r = await client.uploadDocument({
      caseId: params.caseId,
      categoryId: params.categoryId,
      fileName,
      mimeType,
      body: params.body,
      fileUri: params.body === undefined ? params.fileUri : undefined,
      move: params.move,
      onProgress: params.onProgress,
    });
    return { documentId: r.document_id, storagePath: r.storage_path, mimeType: r.mime_type, sizeBytes: r.size_bytes };
  } catch (e) {
    throw toCmsError(e);
  }
}

/**
 * URL to view/download a document. http: an absolute one-time ticket URL (valid 5 minutes, works in <img>/<iframe>/<a>
 * without an auth header). local: the `file://` URI of the stored file.
 */
export async function getDocumentUrl(client: CmsClient, documentId: string, opts: DocumentUrlOptions = {}): Promise<string> {
  try {
    return await client.documentUrl(documentId, opts);
  } catch (e) {
    throw toCmsError(e);
  }
}

/**
 * @deprecated Use `getDocumentUrl(client, documentId, { download })`. Takes a document id now (not a storage path);
 * `expiresIn` is ignored (tickets are valid PHONE_SERVER_DEFAULTS.fileTicketSeconds).
 */
export function getSignedUrl(
  client: CmsClient,
  documentId: string,
  _expiresIn?: number,
  opts: { download?: string | boolean } = {},
): Promise<string> {
  return getDocumentUrl(client, documentId, { download: !!opts.download });
}

/** Web only: downloads the file as a Blob via a ticket URL. On the phone use `getDocumentUrl` (a file:// URI). */
export async function downloadDocument(client: CmsClient, documentId: string): Promise<Blob> {
  if (client.kind === 'local') {
    throw new CmsError('VALIDATION', 'Use getDocumentUrl() on the phone; the file is already local.', {
      detail: 'downloadDocument is http-only',
    });
  }
  const url = await getDocumentUrl(client, documentId, { download: true });
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit' });
  } catch (e) {
    throw toCmsError(new CmsError('NETWORK', undefined, { detail: e instanceof Error ? e.message : String(e), cause: e }));
  }
  if (!res.ok) throw new CmsError(res.status === 404 ? 'NOT_FOUND' : 'STORAGE', undefined, { detail: `HTTP ${res.status}`, status: res.status });
  return res.blob();
}

export interface UpdateDocumentParams {
  fileName?: string;
  categoryId?: string;
}

/** Rename and/or recategorise (engine `update_document`). Omitted fields are left unchanged. */
export async function updateDocument(client: CmsClient, documentId: string, p: UpdateDocumentParams): Promise<void> {
  const fileName = p.fileName?.trim();
  if (p.fileName !== undefined && (!fileName || fileName.length > 255)) {
    throw new CmsError('VALIDATION', 'File name must be 1–255 characters.');
  }
  if (fileName === undefined && p.categoryId === undefined) return;
  await call(client, 'update_document', { p_document_id: documentId, p_file_name: fileName, p_category_id: p.categoryId });
}

export const renameDocument = (client: CmsClient, documentId: string, fileName: string): Promise<void> =>
  updateDocument(client, documentId, { fileName });

export const recategorizeDocument = (client: CmsClient, documentId: string, categoryId: string): Promise<void> =>
  updateDocument(client, documentId, { categoryId });

/** Move to trash (purged after TRASH_RETENTION_DAYS by the phone's daily job). */
export async function softDeleteDocument(client: CmsClient, documentId: string): Promise<void> {
  await call(client, 'soft_delete_document', { p_document_id: documentId });
}

export async function restoreDocument(client: CmsClient, documentId: string): Promise<void> {
  await call(client, 'restore_document', { p_document_id: documentId });
}
