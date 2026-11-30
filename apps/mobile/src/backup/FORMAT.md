# Case Diary backup format (version 1)

Two ways to back up, one manifest format. The code is in `src/backup/`.

## Manifest

```jsonc
{
  "format": "case-diary-backup",   // fixed
  "version": 1,                     // format version; readers refuse newer versions
  "created_at": "2026-11-29T05:04:03.123Z",
  "app_version": "1.0.0",
  "schema_version": 1,              // PRAGMA user_version of the DB; restore refuses a newer schema than the app knows
  "db_file": "cms.db",              // zip entry name, or the Drive file name (cms-<id>.db)
  "db_size": 1234567,
  "db_sha256": "<64 hex>",
  "documents": [ { "key": "<case_id>/<uuid>-<safe_name>", "size": 34567, "sha256": "<64 hex>" } ],  // sorted by key
  "counts": { "cases": 40, "documents": 31 },  // live (not soft-deleted) document rows
  "device_name": "Galaxy A15"       // optional: the phone that made the backup (shown in the restore list)
}
```

- The DB is a consistent copy made with `engine.snapshotDatabase()` (`VACUUM INTO`). It runs while the app and the web
  portal keep working and produces a single file with no WAL.
- `documents` holds every file in the FileStore, listed *after* the snapshot. The engine writes a file before its DB
  row, so every document the snapshot references is listed. Files added after the snapshot are harmless extras, and
  the daily orphan sweep removes them after a restore.
- Keys are validated (`isSafeKey`): no `..`, no empty segments, no backslashes, no leading `/`.
- `parseManifest` checks everything with zod. Readers ignore unknown fields, so new fields can be added without a
  version bump. Bump `version` only when old readers would restore incorrectly.

## Backup file (`.cdbackup`)

A standard ZIP archive that any unzip tool can open:

| Entry | Content |
|---|---|
| `manifest.json` | the manifest (first entry) |
| `cms.db` | the SQLite snapshot |
| `documents/<key>` | each document file |

- **Method 0 (STORE) only.** Documents are PDFs and JPEGs, which do not compress, so compression would only add CPU time.
  Names are UTF-8 (flag bit 11). Data descriptors are not used: the CRC-32 is patched into the local header after the
  data is written, which works because the FileHandle is seekable.
- **ZIP64** records are added automatically above 4 GiB or 65,535 entries. Tests check that fflate reads both the
  plain and the ZIP64 variants.
- **Streaming.** `zip.ts` is a pure TypeScript writer and reader over `ZipSink` and `ByteSource`. `fsio.ts` backs them
  with expo-file-system `FileHandle`, using 1 MB chunks. Memory use stays at one chunk whatever the backup size.
  fflate's streaming `Zip` was not used for three reasons:
  - it has no ZIP64;
  - its async API needs Web Workers, which Hermes does not have;
  - reading back needs the whole archive in memory.
- **Restore** reads the central directory, then the manifest, and checks free space (backup size + 50 MB). It extracts
  `cms.db` and the documents into `<documents>/backup-state/restore-staging/`, checking each entry's CRC-32. It then
  verifies sizes and SHA-256 hashes against the manifest, using native `File.digest`.
  - If the DB is damaged, the restore stops and nothing on the phone changes.
  - Documents that are missing or damaged are reported, and the rest are restored.
- A `content://` file that cannot be read with seeks is first copied to the cache.

## Google Drive layout (scope `drive.file`)

```
My Drive/
  Case Diary Backup/            appProperties.cdRole = root
    snapshots/                  cdRole = snapshots
      cms-20261129-050403.db              cdRole = db,       snap = 20261129-050403
      cms-20261129-050403.manifest.json   cdRole = manifest, snap = 20261129-050403
    documents/                  cdRole = documents
      <uuid>-<safe_name>        cdRole = doc, sha = <sha256>, k0..kN = storage key (split into 100-char chunks)
```

With `drive.file` the app sees only the files it created, so folders are found by `appProperties` and not only by
name. The snapshot id is the UTC time as `YYYYMMDD-HHMMSS`, so ids sort by time.

**Backup run:**
1. Make sure the folders exist.
2. List `documents/` and `snapshots/`.
3. Take a DB snapshot.
4. Upload each document that is not yet on Drive. Storage keys never change (a new upload always gets a new uuid),
   so each document is uploaded once. A Drive copy with the wrong size is replaced.
5. Upload the DB snapshot.
6. Upload the manifest last. The manifest marks the snapshot as complete.
7. Retention:
   - keep the newest 7 complete snapshots;
   - delete older snapshots and incomplete ones (failed runs);
   - delete a document only when none of the retained manifests lists it. That happens 7 backups after it was deleted
     on the phone.
   - Retained manifests are cached in `backup-state/drive-manifests.json`. If one cannot be read, no documents are
     deleted in that run.

**Uploads** use a resumable session for every file. `POST /upload/drive/v3/files?uploadType=resumable` with the
metadata returns a session URI. Then expo-file-system `File.upload` sends the file to that URI with `PUT`
(`BINARY_CONTENT`), streaming it from disk. A file appears on Drive only when its body is complete. **Downloads** use
`File.downloadFileAsync(…?alt=media)`. Bearer tokens come from `GoogleSignin.getTokens()`. A 401 clears the cached
token and retries once. 429 and 5xx responses are retried with backoff.

**Restore:**
0. `restoreFromDrive` first runs the guard set with `setDriveRestoreGuard` (the app lock sets it). After "Erase and
   start again" it asks for the phone's screen lock, when the phone has one, so someone who erased the app cannot
   pull the data back with the Google account signed in on the phone. It is also offered on the first-run screen
   ("I've used Case Diary before — bring my data back", `src/lock/RestoreSetup.tsx`).
1. Pick a snapshot (the newest is first).
2. Download its manifest, the DB and every document it lists into staging.
3. Verify, then swap the data in, as for the backup file.

## Swap (both restores)

`restore.ts: swapInRestoredData` runs synchronously in one JS turn, so nothing can reopen the DB half-way through:
1. `closeEngine()`.
2. Move `cms.db` and its `-wal`/`-shm`/`-journal` files, and the `documents/` folder, to
   `backup-state/pre-restore/`. The previous safety copy is deleted first.
3. Move the staged DB and documents into place.
4. `reopenEngine()`, which re-runs `migrate`, so older backups are upgraded.
5. `PRAGMA quick_check`.

If any step fails, the moves are undone, the engine reopens on the previous data and a `RestoreError(rolledBack)` is
thrown. The safety copy is deleted 7 days after the restore.

## Status

`backup-state/status.json` holds:
- settings (`wifiOnly`);
- the Drive account, last success, last attempt, last error, last snapshot and sizes;
- the last backup file;
- the last restore.

`useBackupStatus()` exposes it, with the live progress and one warning (for example "Last backup 5 days ago").
