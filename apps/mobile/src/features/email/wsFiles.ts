/**
 * "Save WS files to Downloads": copies a draft's attachment files into a folder the user picks once (Android Storage
 * Access Framework). The folder is remembered, so later saves go straight there. Gmail can then attach them from
 * 📎 Attach → Downloads (a mailto: link cannot carry attachments).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File } from 'expo-file-system';
import type { CmsClient } from '@cms/api';
import type { EmailDraftAttachment } from '@cms/shared';
import { copyInChunks, removeQuietly } from '@/backup/fsio';
import { documentFile, mimeFromName } from '@/lib/files';

export const WS_FOLDER_KEY = 'cms.email.wsFolderUri';

async function rememberedFolder(): Promise<Directory | null> {
  const uri = await AsyncStorage.getItem(WS_FOLDER_KEY);
  if (!uri) return null;
  try {
    const dir = new Directory(uri);
    return dir.exists ? dir : null;
  } catch {
    return null;
  }
}

async function pickFolder(): Promise<Directory> {
  const dir = await Directory.pickDirectoryAsync();
  await AsyncStorage.setItem(WS_FOLDER_KEY, dir.uri);
  return dir;
}

/** Forget the folder (next save asks again). */
export function forgetWsFolder(): Promise<void> {
  return AsyncStorage.removeItem(WS_FOLDER_KEY);
}

export interface SaveWsResult {
  saved: number;
  folderName: string;
}

/** Copies every attachment into the remembered folder (asks for it the first time, or if it is gone). */
export async function saveWsFilesToFolder(client: CmsClient, attachments: EmailDraftAttachment[]): Promise<SaveWsResult> {
  let dir = await rememberedFolder();
  if (!dir) dir = await pickFolder();
  const write = async (target: Directory) => {
    let saved = 0;
    for (const a of attachments) {
      const src: File = await documentFile(client, { id: a.document_id, fileName: a.file_name });
      const mime = a.mime_type || mimeFromName(a.file_name);
      const dest = target.createFile(src.name, mime);
      try {
        await copyInChunks(src, dest);
      } catch (e) {
        removeQuietly(dest);
        throw e;
      }
      saved++;
    }
    return saved;
  };
  try {
    return { saved: await write(dir), folderName: dir.name || 'the folder' };
  } catch (e) {
    // The remembered folder may have lost its permission (moved, SD card removed): ask once more.
    await forgetWsFolder();
    const fresh = await pickFolder().catch(() => null);
    if (!fresh) throw e;
    return { saved: await write(fresh), folderName: fresh.name || 'the folder' };
  }
}
