export type BackupPhase =
  | 'snapshot'
  | 'hashing'
  | 'writing'
  | 'uploading'
  | 'cleaning'
  | 'downloading'
  | 'reading'
  | 'verifying'
  | 'replacing'
  | 'done';

export interface BackupProgress {
  phase: BackupPhase;
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
  /** Short line for the UI, e.g. "Uploading documents". */
  label: string;
}

export type ProgressFn = (p: BackupProgress) => void;

export const PHASE_LABEL: Record<BackupPhase, string> = {
  snapshot: 'Preparing the database copy',
  hashing: 'Checking documents',
  writing: 'Writing the backup file',
  uploading: 'Uploading to Google Drive',
  cleaning: 'Removing old backups',
  downloading: 'Downloading from Google Drive',
  reading: 'Reading the backup file',
  verifying: 'Verifying the backup',
  replacing: 'Replacing the data on this phone',
  done: 'Done',
};

export function progress(phase: BackupPhase, filesDone = 0, filesTotal = 0, bytesDone = 0, bytesTotal = 0): BackupProgress {
  return { phase, filesDone, filesTotal, bytesDone, bytesTotal, label: PHASE_LABEL[phase] };
}

/** Throttles progress callbacks to ~10/s (the last one is always delivered by the caller with `flush`). */
export function throttle(fn: ProgressFn | undefined, ms = 100): ProgressFn & { flush(p: BackupProgress): void } {
  let last = 0;
  const f = ((p: BackupProgress) => {
    if (!fn) return;
    const t = Date.now();
    if (t - last >= ms) {
      last = t;
      fn(p);
    }
  }) as ProgressFn & { flush(p: BackupProgress): void };
  f.flush = (p) => {
    last = Date.now();
    fn?.(p);
  };
  return f;
}
