/**
 * "Erase and start again" (forgotten PIN, last resort): deletes the database, its sidecars, the documents folder and
 * any extra folders (backup state incl. the pre-restore safety copy, caches), then reopens a fresh empty database.
 * File-system operations are injected (unit-tested with an in-memory fs).
 */
export interface EraseFs {
  exists(uri: string): boolean;
  remove(uri: string): void;
  mkdirp(uri: string): void;
}

export interface ErasePaths {
  /** Live DB file URI. */
  liveDb: string;
  /** Live documents folder URI. */
  liveDocs: string;
  /** Other files / folders to delete. */
  extra: string[];
}

const DB_SIDECARS = ['', '-wal', '-shm', '-journal'];

/** Synchronous on purpose: close → delete → reopen in one JS turn, so nothing reopens the DB half-way. */
export function eraseLocalData(deps: { closeEngine(): void; reopenEngine(): unknown }, fs: EraseFs, p: ErasePaths): void {
  const liveDocs = p.liveDocs.replace(/\/+$/, '');
  deps.closeEngine();
  try {
    for (const s of DB_SIDECARS) fs.remove(p.liveDb + s);
    fs.remove(liveDocs);
    for (const x of p.extra) fs.remove(x.replace(/\/+$/, ''));
    const left = [...DB_SIDECARS.map((s) => p.liveDb + s), liveDocs].filter((u) => fs.exists(u));
    if (left.length) throw new Error(`could not delete ${left.join(', ')}`);
    fs.mkdirp(liveDocs);
  } finally {
    // Always leave a working (fresh or, on failure, the remaining) database open.
    deps.reopenEngine();
  }
}
