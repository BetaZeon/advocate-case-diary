/**
 * Manual backup file (`.cdbackup`, a STORE zip — see FORMAT.md): create + share / save to a folder, and restore.
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { appDeps, type BackupDeps } from './deps';
import {
  backupFileName,
  BackupFormatError,
  DB_ENTRY,
  DOCUMENTS_PREFIX,
  formatBytes,
  MANIFEST_ENTRY,
  manifestTotalBytes,
  parseManifest,
  type BackupManifest,
} from './format';
import {
  availableBytes,
  backupStateDir,
  copyInChunks,
  ensureDir,
  expoFs,
  fileByteSource,
  fileChunks,
  fileWriter,
  fileZipSink,
  removeQuietly,
  toUri,
} from './fsio';
import { exclusive } from './lock';
import { progress, throttle, type ProgressFn } from './progress';
import { joinUri, RestoreError, swapInRestoredData, verifyStaging } from './restore';
import { takeSnapshot } from './snapshot';
import { setRunning, updateStatus } from './status';
import { readEntry, readEntryBytes, readZipDirectory, utf8Decode, utf8Encode, ZipFormatError, ZipWriter, type ByteSource, type ZipEntry } from './zip';

export const BACKUP_MIME = 'application/octet-stream';
const SPACE_MARGIN = 50 * 1024 * 1024;

function outDir(): Directory {
  return ensureDir(new Directory(Paths.cache, 'backup-out'));
}

export function checkFreeSpace(needed: number, what: string) {
  const free = availableBytes();
  if (free < needed + SPACE_MARGIN) {
    throw new Error(`Not enough free space on this phone to ${what}: about ${formatBytes(needed + SPACE_MARGIN)} is needed, ${formatBytes(free)} is free.`);
  }
}

export interface BackupFileResult {
  uri: string;
  name: string;
  size: number;
  manifest: BackupManifest;
}

/** Writes a complete backup file to the cache folder (previous ones are deleted). Share or save it afterwards. */
export function createBackupFile(onProgress?: ProgressFn, deps: BackupDeps = appDeps): Promise<BackupFileResult> {
  return exclusive('backup file', () => withRunning(() => createBackupFileInner(onProgress, deps)));
}

async function withRunning<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    setRunning(null);
  }
}

async function createBackupFileInner(onProgress: ProgressFn | undefined, deps: BackupDeps): Promise<BackupFileResult> {
  const report = throttle((p) => {
    setRunning({ task: 'file-backup', progress: p });
    onProgress?.(p);
  });
  for (const e of outDir().list()) removeQuietly(e);
  const now = new Date();
  report.flush(progress('snapshot'));
  const snap = await takeSnapshot(deps, {
    dbFileName: DB_ENTRY,
    now,
    hashDocuments: true,
    onProgress: (d, t) => report(progress('hashing', d, t)),
  });
  const name = backupFileName(now);
  const out = new File(outDir(), name);
  try {
    const m = snap.manifest;
    const total = manifestTotalBytes(m);
    checkFreeSpace(total, 'create the backup file');
    const sink = fileZipSink(out);
    const zip = new ZipWriter(sink, { now });
    let bytes = 0;
    const files = m.documents.length + 1;
    let filesDone = 0;
    try {
      await zip.addBytes(MANIFEST_ENTRY, utf8Encode(JSON.stringify(m, null, 1)));
      const tracked = async function* (f: File) {
        for await (const c of fileChunks(f)) {
          bytes += c.length;
          report(progress('writing', filesDone, files, bytes, total));
          yield c;
        }
      };
      await zip.addEntry(DB_ENTRY, m.db_size, tracked(new File(snap.dbUri)));
      filesDone++;
      for (const d of m.documents) {
        await zip.addEntry(DOCUMENTS_PREFIX + d.key, d.size, tracked(new File(snap.docUri(d.key))));
        filesDone++;
      }
      await zip.finish();
    } finally {
      sink.close();
    }
    const size = new File(out.uri).size;
    report.flush(progress('done', files, files, total, total));
    await updateStatus((s) => ({ ...s, file: { lastCreatedAt: now.toISOString(), lastSize: size, lastName: name } }));
    return { uri: out.uri, name, size, manifest: m };
  } catch (e) {
    removeQuietly(out);
    throw e;
  } finally {
    snap.dispose();
  }
}

/** Opens the Android share sheet (Drive, WhatsApp, Gmail, Bluetooth, …). */
export async function shareBackupFile(uri: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone.');
  await Sharing.shareAsync(uri, { mimeType: BACKUP_MIME, dialogTitle: 'Save Case Diary backup' });
}

/** Lets the user pick a folder (Downloads, SD card, USB drive) and copies the backup there. */
export async function saveBackupToFolder(uri: string, name: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  const dir = await Directory.pickDirectoryAsync();
  const src = new File(uri);
  const dest = dir.createFile(name, BACKUP_MIME);
  try {
    await copyInChunks(src, dest, (done) => onProgress?.(done, src.size));
  } catch (e) {
    removeQuietly(dest);
    throw e;
  }
  return dest.uri;
}

export interface RestoreResult {
  manifest: BackupManifest;
  documentsRestored: number;
  /** Documents that could not be restored (missing or damaged in the backup). */
  problems: string[];
}

function stagingDir(): Directory {
  return new Directory(backupStateDir(), 'restore-staging');
}
export function safetyDir(): Directory {
  return new Directory(backupStateDir(), 'pre-restore');
}

/** Opens the picked file; falls back to a cache copy when the content provider cannot seek. */
async function openBackup(uri: string): Promise<{ src: ByteSource & { close(): void }; entries: ZipEntry[]; cleanup(): void }> {
  let firstError: unknown;
  try {
    const src = fileByteSource(new File(uri));
    try {
      return { src, entries: await readZipDirectory(src), cleanup: () => src.close() };
    } catch (e) {
      src.close();
      throw e;
    }
  } catch (e) {
    firstError = e;
  }
  if (uri.startsWith('file://')) throw firstError;
  const local = new File(ensureDir(new Directory(Paths.cache, 'backup-in')), 'picked.cdbackup');
  removeQuietly(local);
  const picked = new File(uri);
  checkFreeSpace(picked.size || 0, 'read the backup file');
  await copyInChunks(picked, local);
  const src = fileByteSource(local);
  try {
    return {
      src,
      entries: await readZipDirectory(src),
      cleanup: () => {
        src.close();
        removeQuietly(local);
      },
    };
  } catch (e) {
    src.close();
    removeQuietly(local);
    throw e;
  }
}

/** Common tail of both restores: verify staging, swap, clean up. */
export async function finishRestore(
  deps: BackupDeps,
  m: BackupManifest,
  staging: Directory,
  problems: string[],
  report: ReturnType<typeof throttle>,
): Promise<RestoreResult> {
  const dbUri = new File(staging, 'cms.db').uri;
  const docsUri = new Directory(staging, 'documents').uri;
  const check = await verifyStaging(m, { dbUri, docsUri }, expoFs, (d, t) => report(progress('verifying', d, t)));
  for (const k of [...check.missing, ...check.damaged]) if (!problems.includes(k)) problems.push(k);
  report.flush(progress('replacing'));
  const safety = safetyDir();
  swapInRestoredData(deps, expoFs, {
    stagingDb: dbUri,
    stagingDocs: docsUri.replace(/\/+$/, ''),
    safetyDir: safety.uri.replace(/\/+$/, ''),
    liveDb: toUri(deps.getDbPath()),
    liveDocs: deps.getDocumentsDir(),
  });
  removeQuietly(staging);
  await updateStatus((s) => ({ ...s, lastRestoreAt: new Date().toISOString() }));
  report.flush(progress('done'));
  return { manifest: m, documentsRestored: m.documents.length - problems.length, problems };
}

/** Restores everything from a `.cdbackup` file (file:// or content:// URI from the document picker). */
export function restoreFromBackupFile(uri: string, onProgress?: ProgressFn, deps: BackupDeps = appDeps): Promise<RestoreResult> {
  return exclusive('restore', () => withRunning(() => restoreFromBackupFileInner(uri, onProgress, deps)));
}

async function restoreFromBackupFileInner(uri: string, onProgress: ProgressFn | undefined, deps: BackupDeps): Promise<RestoreResult> {
  const report = throttle((p) => {
    setRunning({ task: 'restore', progress: p });
    onProgress?.(p);
  });
  report.flush(progress('reading'));
  let opened: Awaited<ReturnType<typeof openBackup>>;
  try {
    opened = await openBackup(uri);
  } catch (e) {
    if (e instanceof ZipFormatError) throw new BackupFormatError(e.message);
    throw e;
  }
  const { src, entries } = opened;
  const staging = stagingDir();
  try {
    const byName = new Map(entries.map((e) => [e.name, e]));
    const me = byName.get(MANIFEST_ENTRY);
    const de = byName.get(DB_ENTRY);
    if (!me || !de) throw new BackupFormatError('This is not a Case Diary backup file.');
    const currentSchema = Number(deps.getEngine().db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
    const m = parseManifest(utf8Decode(await readEntryBytes(src, me)), { maxSchemaVersion: currentSchema });
    const total = manifestTotalBytes(m);
    checkFreeSpace(total, 'restore this backup');

    removeQuietly(staging);
    ensureDir(staging);
    let bytes = 0;
    let filesDone = 0;
    const files = m.documents.length + 1;
    const extract = async (e: ZipEntry, dest: File) => {
      const w = fileWriter(dest);
      try {
        await readEntry(src, e, async (c) => {
          await w.write(c);
          bytes += c.length;
          report(progress('reading', filesDone, files, bytes, total));
        });
      } finally {
        w.close();
      }
    };
    try {
      await extract(de, new File(staging, 'cms.db'));
    } catch (e) {
      throw new RestoreError(`The database in this backup is damaged (${e instanceof Error ? e.message : String(e)}). Nothing was changed.`);
    }
    filesDone++;
    const problems: string[] = [];
    const docsDir = new Directory(staging, 'documents');
    for (const d of m.documents) {
      const e = byName.get(DOCUMENTS_PREFIX + d.key);
      if (!e) {
        problems.push(d.key);
        continue;
      }
      const dest = new File(joinUri(docsDir.uri, d.key));
      try {
        await extract(e, dest);
      } catch {
        removeQuietly(dest);
        problems.push(d.key);
      }
      filesDone++;
    }
    return await finishRestore(deps, m, staging, problems, report);
  } finally {
    opened.cleanup();
    removeQuietly(staging);
  }
}
