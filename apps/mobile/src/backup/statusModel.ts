/** Backup status model + warning rules. Pure (unit-tested); persistence lives in status.ts. */

export interface BackupStatus {
  settings: {
    /** Automatic daily Drive backup only on Wi-Fi / Ethernet (manual "Back up now" ignores it). */
    wifiOnly: boolean;
  };
  drive: {
    account?: { email: string; name?: string | null };
    lastSuccessAt?: string;
    lastAttemptAt?: string;
    lastError?: { at: string; message: string };
    lastSnapshotId?: string;
    /** Bytes uploaded by the last successful run (DB + new documents). */
    lastUploadedBytes?: number;
    /** DB + all documents of the last snapshot. */
    lastBackupBytes?: number;
    lastDocumentCount?: number;
  };
  file: { lastCreatedAt?: string; lastSize?: number; lastName?: string };
  lastRestoreAt?: string;
}

export const DEFAULT_STATUS: BackupStatus = { settings: { wifiOnly: true }, drive: {}, file: {} };

export function normalizeStatus(raw: unknown): BackupStatus {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BackupStatus>;
  return {
    ...r,
    settings: { ...DEFAULT_STATUS.settings, ...(r.settings ?? {}) },
    drive: { ...(r.drive ?? {}) },
    file: { ...(r.file ?? {}) },
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Automatic Drive backup runs when the last success is older than this. */
export const AUTO_INTERVAL_MS = DAY_MS;
/** After a failure, do not retry automatically for this long (foreground checks). */
export const RETRY_AFTER_FAILURE_MS = 2 * 60 * 60 * 1000;

export function isDriveBackupDue(s: BackupStatus, now: Date): boolean {
  if (!s.drive.account) return false;
  const last = s.drive.lastSuccessAt ? Date.parse(s.drive.lastSuccessAt) : 0;
  if (now.getTime() - last < AUTO_INTERVAL_MS) return false;
  const err = s.drive.lastError ? Date.parse(s.drive.lastError.at) : 0;
  return now.getTime() - err >= RETRY_AFTER_FAILURE_MS;
}

export interface BackupWarning {
  level: 'warning' | 'danger';
  message: string;
}

function daysSince(iso: string | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.floor((now.getTime() - t) / DAY_MS);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The one warning the dashboard / settings should show, or null when backups are healthy. */
export function backupWarning(s: BackupStatus, now: Date, opts: { driveConfigured: boolean }): BackupWarning | null {
  const fileDays = daysSince(s.file.lastCreatedAt, now);
  if (opts.driveConfigured && s.drive.account) {
    const days = daysSince(s.drive.lastSuccessAt, now);
    const failing = !!s.drive.lastError && (!s.drive.lastSuccessAt || Date.parse(s.drive.lastError.at) > Date.parse(s.drive.lastSuccessAt));
    const recentFile = fileDays !== null && fileDays < 3;
    if (days === null) {
      if (recentFile) return null;
      return { level: 'warning', message: failing ? `Google Drive backup failed: ${s.drive.lastError!.message}` : 'Google Drive backup has not run yet. Open Backup and tap "Back up now".' };
    }
    if (days >= 3 && !recentFile) {
      return {
        level: days >= 7 ? 'danger' : 'warning',
        message: `Last backup ${plural(days, 'day')} ago.${failing ? ` ${s.drive.lastError!.message}` : ''}`,
      };
    }
    return null;
  }
  if (fileDays === null) return { level: 'warning', message: 'No backup yet. Back up your cases so they are safe if this phone is lost.' };
  if (fileDays >= 7) return { level: fileDays >= 30 ? 'danger' : 'warning', message: `Last backup file was made ${plural(fileDays, 'day')} ago.` };
  return null;
}
