import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { getSignedUrl, type CmsClient, type ExportedFile } from '@cms/api';
import { ALLOWED_UPLOAD_MIME, fileExtension, safeFileName } from '@cms/shared';

export function mimeFromName(name: string, fallback?: string | null): string {
  return ALLOWED_UPLOAD_MIME[fileExtension(name)] ?? fallback ?? 'application/octet-stream';
}

export function isImageMime(mime: string | null | undefined): boolean {
  return !!mime && mime.startsWith('image/');
}

function cacheDir(name: string): Directory {
  const dir = new Directory(Paths.cache, name);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** Download a stored document (signed URL → app cache). Re-uses an existing cached copy. */
export async function downloadToCache(client: CmsClient, doc: { id: string; storagePath: string; fileName: string }): Promise<File> {
  // One folder per document keeps the original file name (shown by viewers / share targets).
  const target = new File(cacheDir(`documents/${doc.id}`), safeFileName(doc.fileName));
  if (target.exists && target.size > 0) return target;
  const url = await getSignedUrl(client, doc.storagePath, 300);
  return File.downloadFileAsync(url, target, { idempotent: true });
}

/** Open with the system viewer (PDF reader, Word, gallery…); falls back to the share sheet. */
export async function openFile(file: File, mimeType: string, title?: string): Promise<void> {
  try {
    if (await file.canPreview({ mimeType })) {
      await file.preview({ mimeType, title });
      return;
    }
  } catch {
    /* fall through to share */
  }
  await shareFile(file, mimeType, title);
}

export async function shareFile(file: File, mimeType: string, title?: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: title ?? file.name });
}

/** Write an exported report (ArrayBuffer from exportReport) into the cache and return the file. */
export async function writeExport(exp: ExportedFile): Promise<File> {
  const file = new File(cacheDir('reports'), safeFileName(exp.fileName));
  if (file.exists) file.delete();
  file.create();
  await file.write(new Uint8Array(exp.data));
  return file;
}

/** Temp file for a freshly generated PDF (scanner). */
export async function writeTempBytes(fileName: string, bytes: Uint8Array): Promise<File> {
  const file = new File(cacheDir('scans'), `${Date.now()}-${safeFileName(fileName)}`);
  file.create({ overwrite: true });
  await file.write(bytes);
  return file;
}
