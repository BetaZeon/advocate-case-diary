/**
 * Takes a consistent local snapshot: the DB via VACUUM INTO (engine.snapshotDatabase, safe while the app and the
 * web portal keep running), then the list of document files. Documents are written to disk before their DB row
 * (see @cms/engine documents.ts), so every document the snapshot references is present in the listing taken after it;
 * extra files (uploaded after the snapshot) are harmless orphans that the daily job sweeps after a restore.
 */
import { File } from 'expo-file-system';
import type { BackupDeps } from './deps';
import { buildManifest, isSafeKey, type BackupManifest, type ManifestDocument } from './format';
import { backupWorkDir, removeQuietly, sha256File, toPath } from './fsio';
import { joinUri } from './restore';

export interface LocalSnapshot {
  /** file:// URI of the DB copy (delete with `dispose()`). */
  dbUri: string;
  /** Documents (key, size, sha256 when `hashDocuments`). */
  documents: ManifestDocument[];
  docUri(key: string): string;
  manifest: BackupManifest;
  dispose(): void;
}

export async function takeSnapshot(
  deps: BackupDeps,
  opts: {
    dbFileName: string;
    now?: Date;
    /** Hash every document (zip backups). Drive hashes only the ones it uploads (pass `knownHashes`). */
    hashDocuments?: boolean | ((key: string) => boolean);
    knownHashes?: Map<string, string>;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<LocalSnapshot> {
  const now = opts.now ?? new Date();
  const engine = deps.getEngine();
  const work = backupWorkDir('snapshot');
  const dbFile = new File(work, opts.dbFileName);
  removeQuietly(dbFile);

  const counts = {
    cases: Number(engine.db.get<{ n: number }>('SELECT count(*) AS n FROM cases')?.n ?? 0),
    documents: Number(engine.db.get<{ n: number }>('SELECT count(*) AS n FROM case_documents WHERE deleted_at IS NULL')?.n ?? 0),
  };
  const schemaVersion = Number(engine.db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0);
  engine.snapshotDatabase(toPath(dbFile.uri));
  const db = new File(dbFile.uri);
  if (!db.exists || db.size <= 0) throw new Error('Could not create the database snapshot.');
  const dbSha = await sha256File(db.uri);

  const docsRoot = deps.getDocumentsDir();
  const docUri = (key: string) => joinUri(docsRoot, key);
  const keys = (await engine.files.listKeys()).filter(isSafeKey).sort();
  const documents: ManifestDocument[] = [];
  let i = 0;
  for (const key of keys) {
    opts.onProgress?.(++i, keys.length);
    const f = new File(docUri(key));
    if (!f.exists) continue; // deleted meanwhile
    const doc: ManifestDocument = { key, size: f.size };
    const want = typeof opts.hashDocuments === 'function' ? opts.hashDocuments(key) : !!opts.hashDocuments;
    const known = opts.knownHashes?.get(key);
    if (known) doc.sha256 = known;
    else if (want) doc.sha256 = await sha256File(f.uri);
    documents.push(doc);
  }

  const manifest = buildManifest({
    createdAt: now,
    appVersion: deps.appVersion,
    schemaVersion,
    dbFile: opts.dbFileName,
    dbSize: db.size,
    dbSha256: dbSha,
    documents,
    counts,
    deviceName: deps.deviceName,
  });
  return {
    dbUri: db.uri,
    documents: manifest.documents,
    docUri,
    manifest,
    dispose: () => removeQuietly(new File(db.uri)),
  };
}
