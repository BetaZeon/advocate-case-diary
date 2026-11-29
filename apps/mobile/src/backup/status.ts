/**
 * Persisted backup status (`<documentDirectory>/backup-state/status.json`), a live progress store and the
 * `useBackupStatus()` hook for the dashboard / settings / backup screen.
 */
import { File } from 'expo-file-system';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDriveConfigured } from './config';
import { backupStateDir } from './fsio';
import type { BackupProgress } from './progress';
import { backupWarning, DEFAULT_STATUS, normalizeStatus, type BackupStatus, type BackupWarning } from './statusModel';

export type { BackupStatus, BackupWarning } from './statusModel';

let cached: BackupStatus | null = null;
const listeners = new Set<() => void>();
let writeChain: Promise<void> = Promise.resolve();

function statusFile(): File {
  return new File(backupStateDir(), 'status.json');
}

export function readStatus(): BackupStatus {
  if (cached) return cached;
  try {
    const f = statusFile();
    cached = f.exists ? normalizeStatus(JSON.parse(f.textSync())) : normalizeStatus(DEFAULT_STATUS);
  } catch {
    cached = normalizeStatus(DEFAULT_STATUS);
  }
  return cached;
}

function emit() {
  for (const l of listeners) l();
}

/** Serialised read-modify-write of the status file. */
export function updateStatus(fn: (s: BackupStatus) => BackupStatus): Promise<void> {
  writeChain = writeChain.then(() => {
    const next = fn(readStatus());
    cached = next;
    try {
      const f = statusFile();
      const tmp = new File(backupStateDir(), 'status.json.tmp');
      tmp.create({ overwrite: true });
      tmp.writeSync(JSON.stringify(next));
      tmp.moveSync(f, { overwrite: true });
    } catch {
      try {
        statusFile().writeSync(JSON.stringify(next));
      } catch {
        // status is advisory; never fail a backup because of it
      }
    }
    emit();
  });
  const done = writeChain;
  writeChain = writeChain.catch(() => undefined);
  return done;
}

// ------------------------------------------------------------------ live progress (in-memory)

export interface RunningTask {
  task: 'drive-backup' | 'file-backup' | 'restore';
  progress: BackupProgress | null;
}

let running: RunningTask | null = null;

export function setRunning(r: RunningTask | null) {
  running = r;
  emit();
}

export function getRunning(): RunningTask | null {
  return running;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Re-render every minute so "N days ago" stays current. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export interface BackupStatusView {
  status: BackupStatus;
  /** Warning to surface on the dashboard/settings (e.g. "Last backup 5 days ago"), or null. */
  warning: BackupWarning | null;
  /** The task in progress, if any (with live progress). */
  running: RunningTask | null;
  driveConfigured: boolean;
}

/**
 * Backup health for any screen. Example (dashboard):
 * ```tsx
 * const { warning } = useBackupStatus();
 * {warning ? <Banner tone={warning.level} text={warning.message} onPress={() => router.push('/backup')} /> : null}
 * ```
 */
export function useBackupStatus(): BackupStatusView {
  const status = useSyncExternalStore(subscribe, readStatus, readStatus);
  const run = useSyncExternalStore(subscribe, getRunning, getRunning);
  const now = useMinuteClock();
  const driveConfigured = isDriveConfigured();
  return { status, warning: backupWarning(status, now, { driveConfigured }), running: run, driveConfigured };
}
