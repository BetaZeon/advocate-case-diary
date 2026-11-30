/**
 * Incremental Google Drive backup and restore. Layout and rules: FORMAT.md → "Google Drive layout".
 */
import { Directory, File } from 'expo-file-system';
import { DRIVE_FOLDER_NAME } from './config';
import { appDeps, type BackupDeps } from './deps';
import type { DriveClient, DriveFile } from './drive';
import { checkFreeSpace, finishRestore, type RestoreResult } from './fileBackup';
import { manifestTotalBytes, parseManifest, snapshotIdFor, type BackupManifest } from './format';
import { backupStateDir, backupWorkDir, ensureDir, removeQuietly } from './fsio';
import { appDriveClient } from './google';
import { exclusive } from './lock';
import {
  decodeKeyProps,
  encodeKeyProps,
  groupSnapshots,
  KEEP_SNAPSHOTS,
  planDocumentDeletes,
  planDocumentUploads,
  planRetention,
  type RemoteDoc,
  type RemoteSnapshotFile,
  type Snapshot,
} from './plan';
import { progress, throttle, type ProgressFn } from './progress';
import { joinUri } from './restore';
import { takeSnapshot } from './snapshot';
import { readStatus, setRunning, updateStatus } from './status';

interface Folders {
  root: string;
  snapshots: string;
  documents: string;
}

async function ensureFolders(drive: DriveClient): Promise<Folders> {
  const root = await drive.ensureFolder(DRIVE_FOLDER_NAME, 'root');
  const [snapshots, documents] = await Promise.all([
    drive.ensureFolder('snapshots', 'snapshots', root),
    drive.ensureFolder('documents', 'documents', root),
  ]);
  return { root, snapshots, documents };
}

export function toRemoteDoc(f: DriveFile): RemoteDoc | null {
  if (f.appProperties?.cdRole !== 'doc') return null;
  const key = decodeKeyProps(f.appProperties);
  if (!key) return null;
  return { id: f.id, key, size: Number(f.size ?? -1), sha256: f.appProperties.sha };
}

export function toSnapshotFile(f: DriveFile): RemoteSnapshotFile | null {
  const role = f.appProperties?.cdRole;
  const snapshotId = f.appProperties?.snap;
  if ((role !== 'db' && role !== 'manifest') || !snapshotId) return null;
  return { id: f.id, role, snapshotId, size: Number(f.size ?? 0) };
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
};
export function mimeForKey(key: string): string {
  const ext = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1).toLowerCase() : '';
  return MIME[ext] ?? 'application/octet-stream';
}

// ------------------------------------------------------------------ manifest cache (keys of retained snapshots)

type ManifestCache = Record<string, string[]>;

function cacheFile() {
  return new File(backupStateDir(), 'drive-manifests.json');
}
function readCache(): ManifestCache {
  try {
    const f = cacheFile();
    return f.exists ? (JSON.parse(f.textSync()) as ManifestCache) : {};
  } catch {
    return {};
  }
}
function writeCache(c: ManifestCache) {
  try {
    const f = cacheFile();
    f.create({ overwrite: true });
    f.writeSync(JSON.stringify(c));
  } catch {
    // cache only
  }
}

async function referencedKeys(drive: DriveClient, retained: Snapshot[], current: BackupManifest, currentId: string): Promise<Set<string> | null> {
  const cache = readCache();
  const next: ManifestCache = { [currentId]: current.documents.map((d) => d.key) };
  for (const s of retained) {
    if (s.snapshotId === currentId) continue;
    let keys = cache[s.snapshotId];
    if (!keys) {
      try {
        keys = parseManifest(await drive.downloadText(s.manifest!.id)).documents.map((d) => d.key);
      } catch {
        return null; // cannot tell what is still referenced → delete nothing this time
      }
    }
    next[s.snapshotId] = keys;
  }
  writeCache(next);
  return new Set(Object.values(next).flat());
}

// ------------------------------------------------------------------ backup

export interface DriveBackupResult {
  snapshotId: string;
  uploadedDocuments: number;
  uploadedBytes: number;
  deletedDocuments: number;
  deletedSnapshots: number;
  manifest: BackupManifest;
}

export function runDriveBackup(
  opts: { onProgress?: ProgressFn; drive?: DriveClient; deps?: BackupDeps; now?: Date } = {},
): Promise<DriveBackupResult> {
  return exclusive('Google Drive backup', async () => {
    const deps = opts.deps ?? appDeps;
    const now = opts.now ?? new Date();
    const report = throttle((p) => {
      setRunning({ task: 'drive-backup', progress: p });
      opts.onProgress?.(p);
    });
    setRunning({ task: 'drive-backup', progress: progress('snapshot') });
    await updateStatus((s) => ({ ...s, drive: { ...s.drive, lastAttemptAt: now.toISOString() } }));
    let snap: Awaited<ReturnType<typeof takeSnapshot>> | null = null;
    const work = backupWorkDir('drive');
    try {
      const drive = opts.drive ?? appDriveClient();
      const folders = await ensureFolders(drive);
      const [docFiles, snapFiles] = await Promise.all([drive.listChildren(folders.documents), drive.listChildren(folders.snapshots)]);
      const remoteDocs = docFiles.map(toRemoteDoc).filter((d): d is RemoteDoc => !!d);
      const remoteByKey = new Map(remoteDocs.map((d) => [d.key, d]));

      const id = snapshotIdFor(now);
      const knownHashes = new Map<string, string>();
      for (const d of remoteDocs) if (d.sha256) knownHashes.set(d.key, d.sha256);
      snap = await takeSnapshot(deps, {
        dbFileName: `cms-${id}.db`,
        now,
        knownHashes,
        hashDocuments: (key) => !remoteByKey.has(key),
        onProgress: (d, t) => report(progress('hashing', d, t)),
      });
      const s = snap;
      const plan = planDocumentUploads(s.documents, remoteDocs);
      for (const r of plan.replace) await drive.deleteFile(r.id);

      const uploadBytes = plan.upload.reduce((n, d) => n + d.size, 0) + s.manifest.db_size;
      const files = plan.upload.length + 2;
      let bytesDone = 0;
      let filesDone = 0;
      const shaByKey = new Map(s.documents.map((d) => [d.key, d.sha256]));
      for (const d of plan.upload) {
        const base = bytesDone;
        await drive.uploadFile({
          name: d.key.slice(d.key.lastIndexOf('/') + 1),
          parentId: folders.documents,
          fileUri: s.docUri(d.key),
          size: d.size,
          mimeType: mimeForKey(d.key),
          appProperties: { cdRole: 'doc', ...(shaByKey.get(d.key) ? { sha: shaByKey.get(d.key)! } : {}), ...encodeKeyProps(d.key) },
          onProgress: (sent) => report(progress('uploading', filesDone, files, base + sent, uploadBytes)),
        });
        bytesDone = base + d.size;
        filesDone++;
        report(progress('uploading', filesDone, files, bytesDone, uploadBytes));
      }

      const dbUp = await drive.uploadFile({
        name: s.manifest.db_file,
        parentId: folders.snapshots,
        fileUri: s.dbUri,
        size: s.manifest.db_size,
        mimeType: 'application/x-sqlite3',
        appProperties: { cdRole: 'db', snap: id },
        onProgress: (sent) => report(progress('uploading', filesDone, files, bytesDone + sent, uploadBytes)),
      });
      bytesDone += s.manifest.db_size;
      filesDone++;

      // The manifest goes last: it marks the snapshot as complete.
      const manifestText = JSON.stringify(s.manifest);
      const mf = new File(work, `cms-${id}.manifest.json`);
      mf.create({ overwrite: true });
      mf.writeSync(manifestText);
      const manUp = await drive.uploadFile({
        name: `cms-${id}.manifest.json`,
        parentId: folders.snapshots,
        fileUri: mf.uri,
        size: mf.size,
        mimeType: 'application/json',
        appProperties: { cdRole: 'manifest', snap: id },
      });
      filesDone++;
      report.flush(progress('cleaning', filesDone, files, bytesDone, uploadBytes));

      // Retention: last KEEP_SNAPSHOTS complete snapshots; then documents no retained snapshot references.
      const all = groupSnapshots([
        ...snapFiles.map(toSnapshotFile).filter((f): f is RemoteSnapshotFile => !!f),
        { id: dbUp.id, role: 'db', snapshotId: id, size: s.manifest.db_size },
        { id: manUp.id, role: 'manifest', snapshotId: id, size: mf.size },
      ]);
      const { retain, remove } = planRetention(all, KEEP_SNAPSHOTS, id);
      for (const r of remove) {
        if (r.db) await drive.deleteFile(r.db.id);
        if (r.manifest) await drive.deleteFile(r.manifest.id);
      }
      let deletedDocuments = 0;
      const referenced = await referencedKeys(drive, retain, s.manifest, id);
      if (referenced) {
        for (const d of planDocumentDeletes(plan.keep.values(), referenced)) {
          await drive.deleteFile(d.id);
          deletedDocuments++;
        }
      }

      const result: DriveBackupResult = {
        snapshotId: id,
        uploadedDocuments: plan.upload.length,
        uploadedBytes: bytesDone,
        deletedDocuments,
        deletedSnapshots: remove.length,
        manifest: s.manifest,
      };
      await updateStatus((st) => ({
        ...st,
        drive: {
          ...st.drive,
          lastSuccessAt: new Date().toISOString(),
          lastError: undefined,
          lastSnapshotId: id,
          lastUploadedBytes: bytesDone,
          lastBackupBytes: manifestTotalBytes(s.manifest),
          lastDocumentCount: s.manifest.documents.length,
        },
      }));
      report.flush(progress('done', files, files, uploadBytes, uploadBytes));
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await updateStatus((st) => ({ ...st, drive: { ...st.drive, lastError: { at: new Date().toISOString(), message } } }));
      throw e;
    } finally {
      snap?.dispose();
      removeQuietly(work);
      setRunning(null);
    }
  });
}

// ------------------------------------------------------------------ list + restore

export interface DriveSnapshotInfo {
  snapshotId: string;
  createdAt: string;
  manifest: BackupManifest | null;
  manifestFileId: string;
  dbFileId: string;
  totalBytes: number | null;
}

/** Complete snapshots on Drive, newest first (with their manifests for counts / sizes). */
export async function listDriveSnapshots(drive: DriveClient = appDriveClient()): Promise<DriveSnapshotInfo[]> {
  const folders = await ensureFolders(drive);
  const files = (await drive.listChildren(folders.snapshots)).map(toSnapshotFile).filter((f): f is RemoteSnapshotFile => !!f);
  const complete = groupSnapshots(files).filter((s) => s.db && s.manifest);
  return Promise.all(
    complete.map(async (s) => {
      let manifest: BackupManifest | null = null;
      try {
        manifest = parseManifest(await drive.downloadText(s.manifest!.id));
      } catch {
        manifest = null;
      }
      return {
        snapshotId: s.snapshotId,
        createdAt: manifest?.created_at ?? snapshotIdToIso(s.snapshotId),
        manifest,
        manifestFileId: s.manifest!.id,
        dbFileId: s.db!.id,
        totalBytes: manifest ? manifestTotalBytes(manifest) : null,
      };
    }),
  );
}

function snapshotIdToIso(id: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(id);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : id;
}

/**
 * Check that runs before every Google Drive restore (set by the app lock). After "Erase and start again" it asks for
 * the phone's screen lock, so someone who erased the app cannot pull the data back with the Google account that is
 * signed in on the phone. It throws when the check fails.
 */
export type DriveRestoreGuard = () => Promise<void>;
let restoreGuard: DriveRestoreGuard | null = null;

export function setDriveRestoreGuard(guard: DriveRestoreGuard | null): void {
  restoreGuard = guard;
}

/** Downloads a snapshot (DB + every document it lists), verifies it and replaces the data on this phone. */
export async function restoreFromDrive(
  snap: DriveSnapshotInfo,
  opts: { onProgress?: ProgressFn; drive?: DriveClient; deps?: BackupDeps } = {},
): Promise<RestoreResult> {
  if (restoreGuard) await restoreGuard();
  return exclusive('restore', async () => {
    const deps = opts.deps ?? appDeps;
    const drive = opts.drive ?? appDriveClient();
    const report = throttle((p) => {
      setRunning({ task: 'restore', progress: p });
      opts.onProgress?.(p);
    });
    const staging = new Directory(backupStateDir(), 'restore-staging');
    try {
      report.flush(progress('downloading'));
      const currentSchema = Number(deps.getEngine().db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
      const m = parseManifest(await drive.downloadText(snap.manifestFileId), { maxSchemaVersion: currentSchema });
      const total = manifestTotalBytes(m);
      checkFreeSpace(total, 'restore this backup');
      removeQuietly(staging);
      ensureDir(staging);

      const folders = await ensureFolders(drive);
      const remote = new Map<string, RemoteDoc>();
      for (const f of await drive.listChildren(folders.documents)) {
        const d = toRemoteDoc(f);
        if (!d) continue;
        const want = m.documents.find((x) => x.key === d.key);
        const prev = remote.get(d.key);
        // Prefer the copy whose size matches the manifest.
        if (!prev || (want && prev.size !== want.size && d.size === want.size)) remote.set(d.key, d);
      }

      const files = m.documents.length + 1;
      let bytes = 0;
      let filesDone = 0;
      const dl = async (id: string, uri: string) => {
        const base = bytes;
        await drive.downloadFile(id, uri, (w) => report(progress('downloading', filesDone, files, base + w, total)));
      };
      await dl(snap.dbFileId, new File(staging, 'cms.db').uri);
      bytes += m.db_size;
      filesDone++;

      const problems: string[] = [];
      const docsUri = new Directory(staging, 'documents').uri;
      for (const d of m.documents) {
        const r = remote.get(d.key);
        if (!r) {
          problems.push(d.key);
          filesDone++;
          continue;
        }
        const uri = joinUri(docsUri, d.key);
        try {
          await dl(r.id, uri);
          if (new File(uri).size !== d.size) {
            removeQuietly(new File(uri));
            await dl(r.id, uri); // one retry for a short read
          }
        } catch {
          removeQuietly(new File(uri));
          problems.push(d.key);
        }
        bytes += d.size;
        filesDone++;
      }
      return await finishRestore(deps, m, staging, problems, report);
    } finally {
      removeQuietly(staging);
      setRunning(null);
    }
  });
}

/** Account currently connected (from the saved status). */
export function driveAccount() {
  return readStatus().drive.account ?? null;
}
