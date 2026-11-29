import type { UploadDocumentParams } from '@cms/api';
import { fileExtension } from '@cms/shared';
import type { PickedFile } from './pickers';

export function baseName(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/** The stored file name: for a single file the user may rename it (the extension is kept). */
export function finalFileName(f: PickedFile, renamed?: string): string {
  if (renamed === undefined) return f.name;
  const ext = fileExtension(f.name);
  const n = renamed.trim().replace(/[\\/]/g, '-');
  return ext ? `${n}.${ext}` : n;
}

/**
 * Picked file → engine upload. Files are local now: the engine imports them straight into document storage.
 * Temp files we created (scan PDFs, camera photos, picker cache copies) are moved; anything else is copied.
 */
export function toUploadParams(f: PickedFile, a: { caseId: string; categoryId: string; renamed?: string }): UploadDocumentParams {
  return {
    caseId: a.caseId,
    categoryId: a.categoryId,
    fileName: finalFileName(f, a.renamed),
    mimeType: f.mimeType,
    fileUri: f.uri,
    ...(f.size != null ? { sizeBytes: f.size } : {}),
    move: !!f.temporary,
  };
}
