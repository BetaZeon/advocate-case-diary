import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { getDocumentUrl, type CmsClient, type ExportedFile } from '@cms/api';
import { ALLOWED_UPLOAD_MIME, fileExtension, safeFileName } from '@cms/shared';
import { toUri } from '@/engine/paths';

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

/**
 * A stored document under its original file name (viewer apps and share targets show the name), as a copy in the
 * cache: the stored file keeps its `<uuid>-name` key and never leaves app-private storage.
 */
export async function documentFile(client: CmsClient, doc: { id: string; fileName: string }): Promise<File> {
  const src = new File(toUri(await getDocumentUrl(client, doc.id)));
  const target = new File(cacheDir(`documents/${doc.id}`), safeFileName(doc.fileName));
  if (target.exists) {
    if (target.size === src.size) return target;
    target.delete();
  }
  await src.copy(target);
  return target;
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

/** An exported report as a File (local transport: already written to the cache by the engine). */
export async function exportedFile(exp: ExportedFile): Promise<File> {
  const target = new File(cacheDir('reports'), safeFileName(exp.fileName));
  if (target.exists) target.delete();
  const src = exp.uri ?? exp.path;
  if (src) {
    await new File(toUri(src)).move(target);
    return target;
  }
  if (!exp.data) throw new Error('The report file is missing.');
  target.create();
  await target.write(new Uint8Array(exp.data));
  return target;
}

/** Temp file for a freshly generated PDF (scanner). */
export async function writeTempBytes(fileName: string, bytes: Uint8Array): Promise<File> {
  const file = new File(cacheDir('scans'), `${Date.now()}-${safeFileName(fileName)}`);
  file.create({ overwrite: true });
  await file.write(bytes);
  return file;
}
