/**
 * Pure planning for the incremental Google Drive backup (unit-tested). See FORMAT.md → "Google Drive layout".
 */

export const KEEP_SNAPSHOTS = 7;

/** A document file already on Drive (decoded from its appProperties). */
export interface RemoteDoc {
  id: string;
  key: string;
  size: number;
  sha256?: string;
}

export interface LocalDoc {
  key: string;
  size: number;
}

export interface RemoteSnapshotFile {
  id: string;
  snapshotId: string;
  role: 'db' | 'manifest';
  size: number;
}

export interface Snapshot {
  snapshotId: string;
  manifest?: RemoteSnapshotFile;
  db?: RemoteSnapshotFile;
}

export interface UploadPlan {
  /** Local documents that are not on Drive yet (or whose Drive copy has the wrong size). */
  upload: LocalDoc[];
  /** Remote files to delete before uploading (wrong size / duplicates of the same key). */
  replace: RemoteDoc[];
  /** Remote documents that are already good, by key. */
  keep: Map<string, RemoteDoc>;
}

/**
 * Which documents to upload. A document is uploaded once and then skipped forever, because storage keys are
 * immutable (`${case_id}/${uuid}-${name}`, a new upload always gets a new uuid). A Drive copy with a different size
 * (an interrupted upload) is replaced; extra Drive copies of the same key are removed.
 */
export function planDocumentUploads(local: LocalDoc[], remote: RemoteDoc[]): UploadPlan {
  const keep = new Map<string, RemoteDoc>();
  const replace: RemoteDoc[] = [];
  const localByKey = new Map(local.map((d) => [d.key, d]));
  for (const r of remote) {
    const l = localByKey.get(r.key);
    const good = l ? r.size === l.size : true; // remote-only docs are judged by planDocumentDeletes
    if (!good) {
      replace.push(r);
      continue;
    }
    if (keep.has(r.key)) replace.push(r);
    else keep.set(r.key, r);
  }
  const upload = local.filter((d) => !keep.has(d.key));
  return { upload, replace, keep };
}

/**
 * Drive documents that no retained snapshot references any more (deleted on the phone at least
 * KEEP_SNAPSHOTS backups ago) — safe to delete. `referenced` = keys listed by the retained manifests,
 * including the one just uploaded.
 */
export function planDocumentDeletes(remoteKept: Iterable<RemoteDoc>, referenced: Set<string>): RemoteDoc[] {
  const out: RemoteDoc[] = [];
  for (const r of remoteKept) if (!referenced.has(r.key)) out.push(r);
  return out;
}

/** Groups Drive snapshot files by snapshot id, newest first. */
export function groupSnapshots(files: RemoteSnapshotFile[]): Snapshot[] {
  const map = new Map<string, Snapshot>();
  for (const f of files) {
    const s = map.get(f.snapshotId) ?? { snapshotId: f.snapshotId };
    if (f.role === 'db') s.db = f;
    else s.manifest = f;
    map.set(f.snapshotId, s);
  }
  return [...map.values()].sort((a, b) => (a.snapshotId < b.snapshotId ? 1 : a.snapshotId > b.snapshotId ? -1 : 0));
}

/**
 * Retention: keep the newest `keep` *complete* snapshots (DB + manifest; the manifest is uploaded last, so it marks
 * a finished backup). Older snapshots and incomplete ones (failed runs) are deleted, except `protect` (the run in
 * progress).
 */
export function planRetention(snapshots: Snapshot[], keep = KEEP_SNAPSHOTS, protect?: string): { retain: Snapshot[]; remove: Snapshot[] } {
  const sorted = groupSort(snapshots);
  const retain = sorted.filter((s) => s.db && s.manifest).slice(0, keep);
  const retainIds = new Set(retain.map((s) => s.snapshotId));
  const remove = sorted.filter((s) => !retainIds.has(s.snapshotId) && s.snapshotId !== protect);
  return { retain, remove };
}

function groupSort(s: Snapshot[]): Snapshot[] {
  return [...s].sort((a, b) => (a.snapshotId < b.snapshotId ? 1 : a.snapshotId > b.snapshotId ? -1 : 0));
}

// ------------------------------------------------------------------ appProperties encoding

/**
 * Drive limits each appProperties entry to 124 bytes (key + value, UTF-8). Storage keys can be ~200 chars, so the
 * key is split across `k0`, `k1`, … (storage keys are ASCII: `safeFileName` keeps only [\w.-]).
 */
export const APP_PROP_CHUNK = 100;

export function encodeKeyProps(key: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (let i = 0, n = 0; i < key.length; i += APP_PROP_CHUNK, n++) props[`k${n}`] = key.slice(i, i + APP_PROP_CHUNK);
  if (key.length === 0) props.k0 = '';
  return props;
}

export function decodeKeyProps(props: Record<string, string> | undefined): string | null {
  if (!props || props.k0 === undefined) return null;
  let key = '';
  for (let n = 0; props[`k${n}`] !== undefined; n++) key += props[`k${n}`];
  return key || null;
}
