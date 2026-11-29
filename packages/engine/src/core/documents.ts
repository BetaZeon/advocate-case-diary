/** Categories, document metadata RPCs (migrations 005 + 015) and file-backed uploads. */
import {
  ALLOWED_UPLOAD_MIME,
  LOCAL_OWNER_ID,
  MAX_UPLOAD_BYTES,
  fileExtension,
  formatBytes,
  safeFileName,
  type CaseDocument,
  type DocumentCategory,
  type EngineArgs,
  type EngineResult,
  type UploadResult,
} from '@cms/shared';
import type { DocumentFile } from '../types';
import { EngineError, isEngineError } from '../types';
import { type Ctx, logActivity } from './context';
import { lockCase } from './transitions';
import { clean, fail, parseUuid } from './util';

// ------------------------------------------------------------------ categories

export function listCategories(ctx: Ctx): DocumentCategory[] {
  return ctx.db.all<DocumentCategory>(
    `SELECT * FROM document_categories ORDER BY (owner_id IS NOT NULL), sort_order, name COLLATE NOCASE, name`,
  );
}

export function createCategory(ctx: Ctx, args: EngineArgs<'create_category'>): DocumentCategory {
  const name = typeof args?.name === 'string' ? args.name.trim() : '';
  if (name.length < 2 || name.length > 100) fail('VALIDATION', 'Category name must be 2–100 characters.');
  return ctx.write(() => {
    const key = name.toLowerCase();
    const clash = ctx.db.all<{ name: string }>(`SELECT name FROM document_categories`).some((c) => c.name.trim().toLowerCase() === key);
    if (clash) fail('DUPLICATE', 'A category with this name already exists.');
    const id = ctx.uuid();
    ctx.db.run(`INSERT INTO document_categories (id, owner_id, code, name, sort_order, created_at) VALUES (?, ?, NULL, ?, 100, ?)`, [
      id,
      LOCAL_OWNER_ID,
      name,
      ctx.nowIso(),
    ]);
    return ctx.db.get<DocumentCategory>(`SELECT * FROM document_categories WHERE id = ?`, [id])!;
  });
}

// ------------------------------------------------------------------ list / update / trash

type DocRow = CaseDocument & { cat_id: string | null; cat_name: string | null; cat_code: string | null };

export function listDocuments(ctx: Ctx, args: EngineArgs<'list_documents'>): EngineResult<'list_documents'> {
  const id = parseUuid(args?.case_id);
  if (!id) return [];
  const filter = args.only_deleted ? 'AND d.deleted_at IS NOT NULL' : args.include_deleted ? '' : 'AND d.deleted_at IS NULL';
  const rows = ctx.db.all<DocRow>(
    `SELECT d.*, dc.id AS cat_id, dc.name AS cat_name, dc.code AS cat_code
       FROM case_documents d LEFT JOIN document_categories dc ON dc.id = d.category_id
      WHERE d.case_id = ? ${filter}
      ORDER BY d.uploaded_at DESC, d.id`,
    [id],
  );
  return rows.map(({ cat_id, cat_name, cat_code, ...d }) => ({
    ...d,
    category: cat_id ? { id: cat_id, name: cat_name as string, code: cat_code } : null,
  }));
}

function requireDocument(ctx: Ctx, documentId: unknown): CaseDocument {
  const id = parseUuid(documentId);
  const d = id ? ctx.db.get<CaseDocument>(`SELECT * FROM case_documents WHERE id = ?`, [id]) : undefined;
  if (!d) fail('NOT_FOUND', `document ${documentId === null || documentId === undefined ? 'null' : String(documentId)}`);
  return d;
}

function findCategory(ctx: Ctx, categoryId: unknown): { id: string; code: string | null; name: string } | undefined {
  const id = parseUuid(categoryId);
  return id ? ctx.db.get(`SELECT id, code, name FROM document_categories WHERE id = ?`, [id]) : undefined;
}

export function updateDocument(ctx: Ctx, args: EngineArgs<'update_document'>): null {
  return ctx.write(() => {
    const d = requireDocument(ctx, args?.p_document_id);
    if (d.deleted_at !== null) fail('INVALID_TRANSITION', 'document is in trash; restore it first');
    const file = clean(args.p_file_name);
    const changes: Record<string, { old: string; new: string }> = {};
    if (file !== null && file !== d.file_name) {
      if ([...file].length > 255) fail('VALIDATION', 'file_name must be at most 255 characters');
      changes.file_name = { old: d.file_name, new: file };
    }
    let categoryId: string | null = null;
    if (args.p_category_id !== null && args.p_category_id !== undefined) {
      const wanted = parseUuid(args.p_category_id);
      if (wanted !== d.category_id) {
        const cat = findCategory(ctx, args.p_category_id);
        if (!cat) fail('NOT_FOUND', `document category ${String(args.p_category_id)}`);
        categoryId = cat.id;
        changes.category_id = { old: d.category_id, new: cat.id };
      }
    }
    if (Object.keys(changes).length === 0) return null;
    ctx.db.run(`UPDATE case_documents SET file_name = ?, category_id = ?, updated_at = ? WHERE id = ?`, [
      changes.file_name ? file : d.file_name,
      categoryId ?? d.category_id,
      ctx.nowIso(),
      d.id,
    ]);
    logActivity(ctx, d.owner_id, d.case_id, 'document_updated', `Document updated: ${file ?? d.file_name}`, {
      document_id: d.id,
      changes,
    });
    return null;
  });
}

export function softDeleteDocument(ctx: Ctx, args: EngineArgs<'soft_delete_document'>): null {
  return ctx.write(() => {
    const d = requireDocument(ctx, args?.p_document_id);
    if (d.deleted_at !== null) fail('INVALID_TRANSITION', 'document is already in trash');
    const now = ctx.nowIso();
    ctx.db.run(`UPDATE case_documents SET deleted_at = ?, updated_at = ? WHERE id = ?`, [now, now, d.id]);
    logActivity(ctx, d.owner_id, d.case_id, 'document_deleted', `Document moved to trash: ${d.file_name}`, {
      document_id: d.id,
      file_name: d.file_name,
    });
    return null;
  });
}

export function restoreDocument(ctx: Ctx, args: EngineArgs<'restore_document'>): null {
  return ctx.write(() => {
    const d = requireDocument(ctx, args?.p_document_id);
    if (d.deleted_at === null) fail('INVALID_TRANSITION', 'document is not in trash');
    ctx.db.run(`UPDATE case_documents SET deleted_at = NULL, updated_at = ? WHERE id = ?`, [ctx.nowIso(), d.id]);
    logActivity(ctx, d.owner_id, d.case_id, 'document_restored', `Document restored from trash: ${d.file_name}`, {
      document_id: d.id,
      file_name: d.file_name,
    });
    return null;
  });
}

// ------------------------------------------------------------------ uploads

const ALLOWED_MIME_VALUES = new Set(Object.values(ALLOWED_UPLOAD_MIME));

/** packages/api validateUpload: checks extension and size, returns the MIME type to store. */
export function validateUpload(fileName: string, sizeBytes: number, mimeType?: string): string {
  const ext = fileExtension(fileName);
  const derived = ALLOWED_UPLOAD_MIME[ext];
  if (!derived) {
    const allowed = Object.keys(ALLOWED_UPLOAD_MIME).map((e) => e.toUpperCase()).join(', ');
    fail('VALIDATION', `File type not allowed. Allowed: ${allowed}.`, `extension "${ext}"`);
  }
  if (sizeBytes <= 0) fail('VALIDATION', 'The file is empty.');
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    fail('VALIDATION', `File is too large (${formatBytes(sizeBytes)}). Maximum is ${formatBytes(MAX_UPLOAD_BYTES)}.`, `size ${sizeBytes} > ${MAX_UPLOAD_BYTES}`);
  }
  return mimeType && ALLOWED_MIME_VALUES.has(mimeType) ? mimeType : derived;
}

interface UploadTarget {
  caseId: string;
  categoryId: string;
  fileName: string;
}

/** Checks that run before any bytes are stored (NOT_FOUND case / category, file name rules). */
function preflight(ctx: Ctx, a: { case_id: string; category_id: string; file_name: string }): UploadTarget {
  const s = lockCase(ctx, a.case_id);
  const cat = findCategory(ctx, a.category_id);
  if (!cat) fail('NOT_FOUND', `document category ${a.category_id ?? 'null'}`);
  const fileName = clean(a.file_name);
  if (fileName === null || [...fileName].length > 255) fail('VALIDATION', 'file_name is required (max 255 characters)');
  return { caseId: s.id, categoryId: cat.id, fileName };
}

/** register_document without the storage lookup: the engine itself stored the bytes and knows the size. */
function registerDocument(ctx: Ctx, t: UploadTarget, storagePath: string, mime: string, size: number): string {
  return ctx.write(() => {
    const s = lockCase(ctx, t.caseId);
    const cat = findCategory(ctx, t.categoryId);
    if (!cat) fail('NOT_FOUND', `document category ${t.categoryId}`);
    if (!ALLOWED_MIME_VALUES.has(mime)) fail('VALIDATION', `file type ${mime} is not allowed`);
    if (size <= 0 || size > MAX_UPLOAD_BYTES) fail('VALIDATION', 'file size must be between 1 byte and 25 MB');
    if (ctx.db.get(`SELECT 1 AS x FROM case_documents WHERE storage_path = ?`, [storagePath])) {
      fail('VALIDATION', 'storage_path is already registered');
    }
    const id = ctx.uuid();
    const now = ctx.nowIso();
    ctx.db.run(
      `INSERT INTO case_documents (id, owner_id, case_id, category_id, file_name, storage_path, mime_type, size_bytes, uploaded_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [id, s.owner_id, s.id, cat.id, t.fileName, storagePath, mime, size, now, now],
    );
    logActivity(ctx, s.owner_id, s.id, 'document_uploaded', `Document uploaded: ${t.fileName} (${cat.name})`, {
      document_id: id,
      file_name: t.fileName,
      category_id: cat.id,
      category_name: cat.name,
      mime_type: mime,
      size_bytes: size,
    });
    if (cat.code === 'jawabdawa_draft' && s.lifecycle === 'allocated' && s.jawabdawa_stage === 'pending_preparation') {
      ctx.db.run(`UPDATE jawabdawa_tracking SET stage = 'prepared', prepared_at = ?, updated_at = ? WHERE case_id = ?`, [now, now, s.id]);
      logActivity(ctx, s.owner_id, s.id, 'jawabdawa_prepared', `Jawabdawa marked prepared (draft uploaded: ${t.fileName})`, {
        at: now,
        auto: true,
        document_id: id,
        from: 'pending_preparation',
        to: 'prepared',
      });
    }
    return id;
  });
}

function storageKey(ctx: Ctx, caseId: string, fileName: string): string {
  return `${caseId}/${ctx.uuid()}-${safeFileName(fileName)}`;
}

async function removeQuietly(ctx: Ctx, key: string): Promise<void> {
  try {
    await ctx.files.delete(key);
  } catch {
    /* the orphan sweep in runDailyJobs is the backstop */
  }
}

function storageError(e: unknown, message: string): EngineError {
  if (isEngineError(e)) return e as EngineError;
  return new EngineError('STORAGE', message, e instanceof Error ? e.message : String(e));
}

export async function addDocumentFromBytes(
  ctx: Ctx,
  a: { case_id: string; category_id: string; file_name: string; mime_type?: string; bytes: Uint8Array },
): Promise<UploadResult> {
  const fileName = (a.file_name ?? '').trim();
  const mime = validateUpload(fileName, a.bytes?.byteLength ?? 0, a.mime_type);
  const t = preflight(ctx, { ...a, file_name: fileName });
  const key = storageKey(ctx, t.caseId, t.fileName);
  try {
    await ctx.files.writeBytes(key, a.bytes);
  } catch (e) {
    await removeQuietly(ctx, key);
    throw storageError(e, 'Upload failed. Please try again.');
  }
  try {
    const id = registerDocument(ctx, t, key, mime, a.bytes.byteLength);
    return { document_id: id, storage_path: key, mime_type: mime, size_bytes: a.bytes.byteLength };
  } catch (e) {
    await removeQuietly(ctx, key);
    throw e;
  }
}

export async function addDocumentFromFile(
  ctx: Ctx,
  a: { case_id: string; category_id: string; file_name: string; mime_type?: string; source_path: string; move?: boolean },
): Promise<UploadResult> {
  const fileName = (a.file_name ?? '').trim();
  // extension check first (size is only known once the file is in the store)
  validateUpload(fileName, 1, a.mime_type);
  const t = preflight(ctx, { ...a, file_name: fileName });
  const key = storageKey(ctx, t.caseId, t.fileName);
  let size: number;
  try {
    size = (await ctx.files.importFile(a.source_path, key, { move: a.move })).size;
  } catch (e) {
    await removeQuietly(ctx, key);
    throw storageError(e, 'Upload failed. Please try again.');
  }
  try {
    const mime = validateUpload(fileName, size, a.mime_type);
    const id = registerDocument(ctx, t, key, mime, size);
    return { document_id: id, storage_path: key, mime_type: mime, size_bytes: size };
  } catch (e) {
    await removeQuietly(ctx, key);
    throw e;
  }
}

export async function getDocumentFile(ctx: Ctx, documentId: string): Promise<DocumentFile> {
  const d = requireDocument(ctx, documentId);
  let exists = false;
  try {
    exists = await ctx.files.exists(d.storage_path);
  } catch {
    exists = false;
  }
  if (!exists) fail('STORAGE', 'File not found.', d.storage_path);
  return { path: ctx.files.absolutePath(d.storage_path), file_name: d.file_name, mime_type: d.mime_type, size_bytes: d.size_bytes };
}
