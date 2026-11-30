/**
 * Backup manifest (format v1). Pure: no native imports, so it is unit-tested in Node. See FORMAT.md.
 */
import { z } from 'zod';

export const BACKUP_FORMAT = 'case-diary-backup';
export const BACKUP_VERSION = 1;
/** File name of the manifest inside a `.cdbackup` zip. */
export const MANIFEST_ENTRY = 'manifest.json';
/** File name of the database inside a `.cdbackup` zip. */
export const DB_ENTRY = 'cms.db';
/** Prefix of document entries inside a `.cdbackup` zip: `documents/<storage key>`. */
export const DOCUMENTS_PREFIX = 'documents/';
export const BACKUP_FILE_EXTENSION = '.cdbackup';

export interface ManifestDocument {
  /** FileStore key, `${case_id}/${uuid}-${safe_file_name}`. */
  key: string;
  size: number;
  /** Lower-case hex SHA-256 of the file. Always written by this app; optional for forward compatibility. */
  sha256?: string;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** ISO-8601 UTC. */
  created_at: string;
  app_version: string;
  /** SQLite `PRAGMA user_version` of the snapshot (engine SCHEMA_VERSION). */
  schema_version: number;
  /** Entry name in the zip (`cms.db`) or Drive file name (`cms-<id>.db`). */
  db_file: string;
  db_size: number;
  db_sha256: string;
  documents: ManifestDocument[];
  counts: { cases: number; documents: number };
  /** Name of the phone that made the backup (optional; shown in the restore list). */
  device_name?: string;
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/** Storage keys never contain `..`, empty segments, backslashes or a leading slash. */
export function isSafeKey(key: string): boolean {
  if (!key || key.length > 1024 || key.startsWith('/')) return false;
  return key.split('/').every((p) => p !== '' && p !== '.' && p !== '..' && !p.includes('\\') && !p.includes('\0'));
}

const documentSchema = z.object({
  key: z.string().refine(isSafeKey, 'unsafe document key'),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256_RE).optional(),
});

const manifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().positive(),
  created_at: z.string().min(1),
  app_version: z.string(),
  schema_version: z.number().int().nonnegative().default(0),
  db_file: z.string().min(1),
  db_size: z.number().int().positive(),
  db_sha256: z.string().regex(SHA256_RE),
  documents: z.array(documentSchema),
  counts: z.object({ cases: z.number().int().nonnegative(), documents: z.number().int().nonnegative() }),
  device_name: z.string().optional(),
});

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export function buildManifest(a: {
  createdAt: Date;
  appVersion: string;
  schemaVersion: number;
  dbFile: string;
  dbSize: number;
  dbSha256: string;
  documents: ManifestDocument[];
  counts: { cases: number; documents: number };
  deviceName?: string;
}): BackupManifest {
  const seen = new Set<string>();
  const documents: ManifestDocument[] = [];
  for (const d of a.documents) {
    if (!isSafeKey(d.key)) throw new BackupFormatError(`Unsafe document key: ${d.key}`);
    if (seen.has(d.key)) continue;
    seen.add(d.key);
    documents.push(d.sha256 ? { key: d.key, size: d.size, sha256: d.sha256.toLowerCase() } : { key: d.key, size: d.size });
  }
  documents.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    created_at: a.createdAt.toISOString(),
    app_version: a.appVersion,
    schema_version: a.schemaVersion,
    db_file: a.dbFile,
    db_size: a.dbSize,
    db_sha256: a.dbSha256.toLowerCase(),
    documents,
    counts: a.counts,
    ...(a.deviceName?.trim() ? { device_name: a.deviceName.trim().slice(0, 200) } : {}),
  };
}

/**
 * Parses and checks a manifest. Rejects other formats, newer format versions, and a backup made by a newer
 * database schema than this app knows (`maxSchemaVersion`), since the app could not open it.
 */
export function parseManifest(input: unknown, opts: { maxSchemaVersion?: number } = {}): BackupManifest {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new BackupFormatError('This is not a Case Diary backup (the manifest is not valid JSON).');
    }
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== BACKUP_FORMAT) {
    throw new BackupFormatError('This is not a Case Diary backup.');
  }
  const version = (raw as { version?: unknown }).version;
  if (typeof version === 'number' && version > BACKUP_VERSION) {
    throw new BackupFormatError('This backup was made by a newer version of Case Diary. Update the app, then restore.');
  }
  const r = manifestSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new BackupFormatError(`The backup manifest is damaged (${i ? `${i.path.join('.')}: ${i.message}` : 'invalid'}).`);
  }
  const m = r.data as BackupManifest;
  if (opts.maxSchemaVersion !== undefined && m.schema_version > opts.maxSchemaVersion) {
    throw new BackupFormatError('This backup was made by a newer version of Case Diary. Update the app, then restore.');
  }
  const keys = new Set<string>();
  for (const d of m.documents) {
    if (keys.has(d.key)) throw new BackupFormatError(`The backup manifest lists ${d.key} twice.`);
    keys.add(d.key);
  }
  return m;
}

export function manifestTotalBytes(m: BackupManifest): number {
  return m.db_size + m.documents.reduce((s, d) => s + d.size, 0);
}

/** `2026-11-29T05:04:03.123Z` → `20261129-050403` (UTC; sortable; used for Drive snapshot names). */
export function snapshotIdFor(d: Date): string {
  const iso = d.toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

/** Local-time file name for a manual backup, e.g. `CaseDiary-2026-11-29-1034.cdbackup`. */
export function backupFileName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `CaseDiary-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${BACKUP_FILE_EXTENSION}`;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
