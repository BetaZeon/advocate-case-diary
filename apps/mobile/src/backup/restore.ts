/**
 * Restore core: verify the staged files against the manifest, then swap them in place of the live data with a
 * pre-restore safety copy and rollback. File-system operations are injected (unit-tested with an in-memory fs).
 *
 * The swap is fully synchronous on purpose: closeEngine → renames → reopenEngine run in one JS turn, so nothing else
 * (UI queries, the web-portal HTTP handler) can reopen the database half-way through.
 */
import type { BackupDeps } from './deps';
import type { BackupManifest } from './format';

export class RestoreError extends Error {
  constructor(
    message: string,
    readonly rolledBack = false,
  ) {
    super(message);
    this.name = 'RestoreError';
  }
}

export interface StagingCheck {
  /** Documents listed in the manifest that are absent from the staging folder. */
  missing: string[];
  /** Documents with the wrong size or SHA-256. They are removed from staging. */
  damaged: string[];
}

export interface VerifyFs {
  size(uri: string): number; // -1 when missing
  sha256(uri: string): Promise<string>;
  remove(uri: string): void;
}

export function joinUri(base: string, rel: string): string {
  return `${base.replace(/\/+$/, '')}/${rel.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Throws if the staged DB does not match the manifest (the restore must not continue). Damaged/missing documents
 * are reported, not fatal: the advocate is better off with the case data and the other documents than with nothing.
 */
export async function verifyStaging(
  m: BackupManifest,
  staging: { dbUri: string; docsUri: string },
  fs: VerifyFs,
  onProgress?: (done: number, total: number) => void,
): Promise<StagingCheck> {
  const dbSize = fs.size(staging.dbUri);
  if (dbSize < 0) throw new RestoreError('The backup database is missing.');
  if (dbSize !== m.db_size || (await fs.sha256(staging.dbUri)) !== m.db_sha256) {
    throw new RestoreError('The backup database is damaged (checksum mismatch). Nothing was changed on this phone.');
  }
  const missing: string[] = [];
  const damaged: string[] = [];
  let i = 0;
  for (const d of m.documents) {
    onProgress?.(++i, m.documents.length);
    const uri = joinUri(staging.docsUri, d.key);
    const size = fs.size(uri);
    if (size < 0) {
      missing.push(d.key);
      continue;
    }
    if (size !== d.size || (d.sha256 && (await fs.sha256(uri)) !== d.sha256)) {
      damaged.push(d.key);
      fs.remove(uri);
    }
  }
  return { missing, damaged };
}

export interface SwapFs {
  exists(uri: string): boolean;
  /** Rename a file or folder (destination must not exist). */
  move(from: string, to: string): void;
  remove(uri: string): void;
  mkdirp(uri: string): void;
}

export interface SwapPaths {
  /** Staged DB file (verified). */
  stagingDb: string;
  /** Staged documents folder (verified); may not exist when the backup has no documents. */
  stagingDocs: string;
  /** Where the current data is moved to (emptied first). */
  safetyDir: string;
  /** Live DB file URI (from deps.getDbPath()). */
  liveDb: string;
  /** Live documents folder URI (from deps.getDocumentsDir()). */
  liveDocs: string;
}

const DB_SIDECARS = ['', '-wal', '-shm', '-journal'];

/**
 * Replaces the live database and documents with the staged ones. On any failure the previous data is moved back and
 * the engine reopened on it; a RestoreError(rolledBack = true) is thrown.
 */
export function swapInRestoredData(deps: Pick<BackupDeps, 'closeEngine' | 'reopenEngine'>, fs: SwapFs, p: SwapPaths): void {
  const liveDocs = p.liveDocs.replace(/\/+$/, '');
  const safetyDb = `${p.safetyDir}/cms.db`;
  const safetyDocs = `${p.safetyDir}/documents`;
  if (!fs.exists(p.stagingDb)) throw new RestoreError('The restored database is missing.');

  fs.remove(p.safetyDir);
  fs.mkdirp(p.safetyDir);

  const moved: [from: string, to: string][] = [];
  const placed: string[] = [];
  const move = (from: string, to: string) => {
    fs.move(from, to);
    moved.push([from, to]);
  };

  deps.closeEngine();
  try {
    for (const s of DB_SIDECARS) if (fs.exists(p.liveDb + s)) move(p.liveDb + s, safetyDb + s);
    if (fs.exists(liveDocs)) move(liveDocs, safetyDocs);

    fs.move(p.stagingDb, p.liveDb);
    placed.push(p.liveDb);
    if (fs.exists(p.stagingDocs)) fs.move(p.stagingDocs.replace(/\/+$/, ''), liveDocs);
    else fs.mkdirp(liveDocs);
    placed.push(liveDocs);

    const engine = deps.reopenEngine();
    const check = engine.db.get<Record<string, unknown>>('PRAGMA quick_check');
    const verdict = check ? String(Object.values(check)[0]) : 'no result';
    if (verdict !== 'ok') throw new Error(`database check failed: ${verdict}`);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    try {
      deps.closeEngine();
      for (const s of DB_SIDECARS) if (s && fs.exists(p.liveDb + s)) fs.remove(p.liveDb + s);
      for (const x of placed) fs.remove(x);
      for (const [from, to] of moved.reverse()) if (fs.exists(to)) fs.move(to, from);
      deps.reopenEngine();
    } catch (e2) {
      throw new RestoreError(
        `Restore failed (${reason}) and the previous data could not be put back automatically (${e2 instanceof Error ? e2.message : String(e2)}). ` +
          'Do not uninstall the app; your previous data is kept in the pre-restore folder.',
      );
    }
    throw new RestoreError(`Restore failed: ${reason}. Your previous data was put back.`, true);
  }
}
