import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES, fileExtension, formatBytes } from '@cms/shared';
import { mimeFromName } from '@/lib/files';

/** A local file ready to be enqueued. */
export interface PickedFile {
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
  /** We created this temp file (scan PDF / camera photo) — delete it after copying into the queue. */
  temporary?: boolean;
}

export interface PickResult {
  files: PickedFile[];
  rejected: string[];
}

function check(name: string, size?: number | null): string | null {
  if (!ALLOWED_UPLOAD_MIME[fileExtension(name)]) return `${name}: file type not allowed`;
  if (size != null && size > MAX_UPLOAD_BYTES) return `${name}: too large (${formatBytes(size)}, max ${formatBytes(MAX_UPLOAD_BYTES)})`;
  if (size === 0) return `${name}: file is empty`;
  return null;
}

function partition(files: PickedFile[]): PickResult {
  const ok: PickedFile[] = [];
  const rejected: string[] = [];
  for (const f of files) {
    const err = check(f.name, f.size);
    if (err) rejected.push(err);
    else ok.push(f);
  }
  return { files: ok, rejected };
}

/** "Upload file": PDFs, images and Office documents, multiple selection. */
export async function pickDocuments(): Promise<PickResult | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: [...new Set(Object.values(ALLOWED_UPLOAD_MIME))],
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (res.canceled) return null;
  return partition(
    res.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: mimeFromName(a.name, a.mimeType), size: a.size ?? undefined, temporary: true })),
  );
}

function photoName(prefix: string, fileName: string | null | undefined, mime: string | null | undefined): string {
  const ext = mime === 'image/png' ? 'png' : 'jpg';
  if (fileName && ALLOWED_UPLOAD_MIME[fileExtension(fileName)]) return fileName;
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  return `${prefix}-${stamp}.${ext}`;
}

function fromImageResult(res: ImagePicker.ImagePickerResult, prefix: string): PickResult | null {
  if (res.canceled) return null;
  return partition(
    res.assets.map((a) => {
      const name = photoName(prefix, a.fileName, a.mimeType);
      return { uri: a.uri, name, mimeType: mimeFromName(name, a.mimeType), size: a.fileSize ?? undefined, temporary: prefix === 'Photo' };
    }),
  );
}

/** "Photo": capture with the camera. */
export async function takePhoto(): Promise<PickResult | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Camera permission is required to take photos. Enable it in Android Settings → Apps → Case Diary.');
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, exif: false });
  return fromImageResult(res, 'Photo');
}

/** "Gallery": pick existing images (Android Photo Picker — no storage permission needed). */
export async function pickFromGallery(): Promise<PickResult | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.8, exif: false });
  return fromImageResult(res, 'Image');
}
